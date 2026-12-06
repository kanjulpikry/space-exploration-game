// The game's rules and state, with no drawing and no browser in it: the ship and its fuel, hold and
// drift; the planets, their hidden sites and what scanning them yields; Kanjul Station's dock; the
// Hollow Star's pull; the ion storm; the mission clock; the discovery log. step() advances one fixed
// step and returns what happened as bit flags, so the caller can play sounds and announce without
// the world knowing about screens.
import { DERELICT, MISSION, PLANETS, RETURN_CRUISE, SCAN, SHIP, STATION, STORM, WELL, WORLD } from './config.js';

export const EVENT_SCAN = 1;
export const EVENT_DISCOVERY = 2;
export const EVENT_FUEL = 4;
export const EVENT_DELIVER = 8;
export const EVENT_DOCK = 16;
export const EVENT_WARN = 32;
export const EVENT_PING = 64;
export const EVENT_WIN = 128;
export const EVENT_LOSE = 256;
export const EVENT_DENIED = 512;
export const EVENT_STORM = 1024;
export const EVENT_UNDOCK = 2048;
export const EVENT_SIGNAL = 4096;

export const LOG_INFO = 'info';
export const LOG_FIND = 'find';
export const LOG_FUEL = 'fuel';
export const LOG_WARN = 'warn';
export const LOG_DELIVER = 'deliver';

export const OUTCOME_WIN = 'win';
export const OUTCOME_CLOCK = 'clock';
export const OUTCOME_ADRIFT = 'adrift';
export const OUTCOME_WELL = 'well';

const PARTICLES = 260;
const FUEL_PER_SPEED = SHIP.burn / SHIP.accel;

/** The Hollow Star's pull at (x, y), written into `out` (px/s^2). */
export function gravityAt(x, y, out) {
  const dx = WELL.x - x;
  const dy = WELL.y - y;
  const d2 = dx * dx + dy * dy;
  if (d2 > WELL.influence * WELL.influence || d2 < 1) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const d = Math.sqrt(d2);
  const r = Math.max(d, WELL.core);
  const fade = Math.min(1, (WELL.influence - d) / 250);
  const a = (WELL.strength / (r * r)) * fade;
  out.x = (dx / d) * a;
  out.y = (dy / d) * a;
  return out;
}

export function formatClock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** World distance as the HUD shows it: 1 px is 10 km. */
export function formatDistance(px) {
  const km = Math.round(px / 10) * 100;
  return km >= 10000 ? `${(km / 1000).toFixed(0)}k km` : `${(km / 1000).toFixed(1)}k km`;
}

export function createWorld(random) {
  const gravity = { x: 0, y: 0 };
  const ship = {
    x: 0, y: 0, vx: 0, vy: 0, angle: 0, fuel: SHIP.fuel, cargo: 0,
    thrusting: false, thrustX: 0, thrustY: 0, braking: false,
    docked: true, unloadTimer: 0, canDock: false, adriftTimer: 0, inStorm: false,
  };
  const particles = [];
  for (let i = 0; i < PARTICLES; i += 1) particles.push({ life: 0, max: 1, x: 0, y: 0, vx: 0, vy: 0, size: 2, color: '#fff' });
  let fxSeed = 1;
  function fx() {
    fxSeed = (fxSeed * 1664525 + 1013904223) >>> 0;
    return fxSeed / 4294967296;
  }

  const state = {
    time: 0,
    clock: MISSION.seconds,
    ship,
    delivered: 0,
    planets: [],
    derelict: null,
    targets: [],
    storm: { warned: false, active: false, x: 0, y: 0, vx: 0, vy: 0, radius: STORM.radius, age: 0, planned: { x: 0, y: 0, vx: 0, vy: 0 } },
    scan: { active: false, kind: 'lock', target: null, t: 0, duration: 1, x: 0, y: 0, radius: 0 },
    pingCooldown: 0,
    log: [],
    toasts: [],
    rings: [],
    particles,
    message: { text: '', kind: LOG_INFO, timer: 0 },
    prompt: { text: '', kind: LOG_INFO },
    outcome: null,
    score: 0,
    grade: '',
    flags: { lowFuel: false, minute: false, half: false, holdFull: false },
    stats: { surveyed: 0, discoveries: 0, fuelBurned: 0, collected: 0, trips: 0, route: [], derelict: false, closest: Infinity },
  };

  function addLog(text, kind) {
    state.log.push({ text, kind, time: state.time });
    if (state.log.length > 80) state.log.shift();
  }

  function toast(kicker, title, detail, kind) {
    if (state.toasts.length > 5) state.toasts.splice(1, 1);
    state.toasts.push({ kicker, title, detail, kind, age: 0 });
  }

  function say(text, kind) {
    state.message.text = text;
    state.message.kind = kind;
    state.message.timer = 2.4;
  }

  function vary(site) {
    return site.amount + (site.vary > 0 && random() < 0.5 ? site.vary : 0);
  }

  function makeBody(def, isDerelict) {
    const sites = def.sites.map((site) => {
      const amount = vary(site);
      return { kind: site.kind, name: site.name, amount, left: amount, found: false };
    });
    return {
      id: def.id, name: def.name, x: def.x, y: def.y, r: def.r, color: def.color, shade: def.shade || '#222',
      ring: Boolean(def.ring), derelict: isDerelict, sites,
      surveyed: false, hint: null, revealed: !isDerelict, depleted: false,
      range: isDerelict ? DERELICT.range : def.r + SCAN.range,
      flash: 0,
    };
  }

  function reset() {
    state.time = 0;
    state.clock = MISSION.seconds;
    state.delivered = 0;
    state.planets = PLANETS.map((def) => makeBody(def, false));
    state.derelict = makeBody(DERELICT, true);
    state.targets = state.planets.concat([state.derelict]);
    dockShip();
    ship.fuel = SHIP.fuel;
    ship.cargo = 0;
    ship.canDock = false;
    ship.unloadTimer = 0;
    ship.adriftTimer = 0;
    ship.angle = 0;
    ship.thrusting = false;
    ship.braking = false;
    ship.inStorm = false;

    // The storm's path is rolled now (so a replay of the same seed meets the same weather): it forms
    // out past Vey's Reach and drifts west-southwest toward the Hollow Star and Teth Prime.
    const storm = state.storm;
    storm.warned = false;
    storm.active = false;
    storm.age = 0;
    storm.planned.x = 4300 + random() * 400;
    storm.planned.y = 900 + random() * 900;
    const aimX = 2700 + random() * 400;
    const aimY = 1400 + random() * 560;
    const dx = aimX - storm.planned.x;
    const dy = aimY - storm.planned.y;
    const d = Math.hypot(dx, dy);
    storm.planned.vx = (dx / d) * STORM.speed;
    storm.planned.vy = (dy / d) * STORM.speed;

    state.scan.active = false;
    state.scan.target = null;
    state.pingCooldown = 0;
    state.log.length = 0;
    state.toasts.length = 0;
    state.rings.length = 0;
    for (const p of particles) p.life = 0;
    state.message.timer = 0;
    state.outcome = null;
    state.score = 0;
    state.grade = '';
    state.flags.lowFuel = false;
    state.flags.minute = false;
    state.flags.half = false;
    state.flags.holdFull = false;
    const stats = state.stats;
    stats.surveyed = 0;
    stats.discoveries = 0;
    stats.fuelBurned = 0;
    stats.collected = 0;
    stats.trips = 0;
    stats.route = [STATION.short];
    stats.derelict = false;
    stats.closest = Infinity;
    fxSeed = (Math.floor(random() * 4294967296) | 1) >>> 0;
    addLog(`Docked at ${STATION.name}. Deliver ${MISSION.goal} units of salvage.`, LOG_INFO);
    addLog('Six worlds on the scope, none surveyed. Fly close and scan.', LOG_INFO);
    updatePrompt();
  }

  function dockPort() {
    return { x: STATION.x + STATION.radius + 30, y: STATION.y };
  }

  function dockShip() {
    const port = dockPort();
    ship.x = port.x;
    ship.y = port.y;
    ship.vx = 0;
    ship.vy = 0;
    ship.docked = true;
  }

  // ---- effects (visual only, but simulated here so a staged screenshot shows real history) ----

  function spawnParticle(x, y, vx, vy, life, size, color) {
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      if (p.life > 0) continue;
      p.x = x;
      p.y = y;
      p.vx = vx;
      p.vy = vy;
      p.life = life;
      p.max = life;
      p.size = size;
      p.color = color;
      return;
    }
  }

  function burst(x, y, count, speed, color) {
    for (let i = 0; i < count; i += 1) {
      const a = fx() * Math.PI * 2;
      const s = speed * (0.3 + fx() * 0.7);
      spawnParticle(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.6 + fx() * 0.9, 1.5 + fx() * 2.5, color);
    }
  }

  function ring(x, y, max, speed, color) {
    state.rings.push({ x, y, r: 4, max, speed, color });
  }

  function updateFx(dt) {
    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - 1.6 * dt;
      p.vy *= 1 - 1.6 * dt;
    }
    for (let i = state.rings.length - 1; i >= 0; i -= 1) {
      const r = state.rings[i];
      r.r += r.speed * dt;
      if (r.r >= r.max) state.rings.splice(i, 1);
    }
    if (state.toasts.length > 0) {
      state.toasts[0].age += dt;
      if (state.toasts[0].age > 3.4) state.toasts.shift();
    }
    if (state.message.timer > 0) state.message.timer -= dt;
    for (const body of state.targets) if (body.flash > 0) body.flash = Math.max(0, body.flash - dt);
  }

  // ---- queries the HUD and the autopilot share ----

  function distTo(body) {
    return Math.hypot(body.x - ship.x, body.y - ship.y);
  }

  /** The scannable body whose range the ship is in (nearest surface first), or null. */
  function bodyInRange() {
    let best = null;
    let bestGap = Infinity;
    for (const body of state.targets) {
      const d = distTo(body);
      if (d > body.range) continue;
      if (body.derelict && !body.revealed && d > DERELICT.range) continue;
      const gap = d - body.r;
      if (gap < bestGap) {
        bestGap = gap;
        best = body;
      }
    }
    return best;
  }

  function hasLeft(body) {
    for (const site of body.sites) if (site.kind !== 'beacon' && site.left > 0) return true;
    return false;
  }

  /** Rough fuel and seconds to get home from here: cancel the drift away, climb out of the well, cruise and stop. */
  function returnEstimate(out) {
    const dx = STATION.x - ship.x;
    const dy = STATION.y - ship.y;
    const d = Math.hypot(dx, dy) || 1;
    const along = (ship.vx * dx + ship.vy * dy) / d;
    const away = Math.max(0, -along);
    const sideways = Math.abs((ship.vx * dy - ship.vy * dx) / d);
    let fuel = (away + sideways * 0.6 + 2 * RETURN_CRUISE) * FUEL_PER_SPEED;
    const wd = Math.hypot(WELL.x - ship.x, WELL.y - ship.y);
    if (wd < WELL.influence) fuel += Math.sqrt((2 * WELL.strength) / Math.max(wd, WELL.core)) * FUEL_PER_SPEED * 0.6;
    if (ship.docked || d < STATION.dockRange) fuel = 0;
    out.fuel = Math.ceil(fuel);
    out.seconds = ship.docked ? 0 : d / RETURN_CRUISE + 3;
    out.distance = d;
    return out;
  }

  // ---- the scanner ----

  function tryScan() {
    const scan = state.scan;
    if (scan.active) return 0;
    if (ship.docked) {
      say('Docked: thrust any direction to launch first.', LOG_INFO);
      return EVENT_DENIED;
    }
    if (ship.inStorm) {
      say('Ion storm interference: the scanner is blind in here.', LOG_WARN);
      return EVENT_DENIED;
    }
    const body = bodyInRange();
    if (body) {
      if (body.depleted) {
        say(`${body.name} is stripped: nothing left to recover.`, LOG_INFO);
        return EVENT_DENIED;
      }
      const speed = Math.hypot(ship.vx, ship.vy);
      if (speed > SCAN.maxSpeed) {
        say(`Too fast to lock on ${body.name}: ${Math.round(speed)} > ${SCAN.maxSpeed}. Brake (Shift/Space) and scan again.`, LOG_WARN);
        return EVENT_DENIED;
      }
      if (body.surveyed && ship.cargo >= SHIP.hold && !hasFuelLeft(body)) {
        say('Hold full: deliver to Kanjul Station before recovering more.', LOG_WARN);
        return EVENT_DENIED;
      }
      scan.active = true;
      scan.kind = 'lock';
      scan.target = body;
      scan.t = 0;
      scan.duration = SCAN.seconds;
      return EVENT_SCAN;
    }
    if (state.pingCooldown > 0) {
      say(`Long-range array recharging (${state.pingCooldown.toFixed(1)} s).`, LOG_INFO);
      return EVENT_DENIED;
    }
    scan.active = true;
    scan.kind = 'ping';
    scan.target = null;
    scan.t = 0;
    scan.duration = SCAN.pingSeconds;
    scan.x = ship.x;
    scan.y = ship.y;
    scan.radius = 0;
    scan.hits = 0;
    state.pingCooldown = SCAN.pingCooldown + SCAN.pingSeconds;
    ring(ship.x, ship.y, 80, 240, '#9fd8ff');
    return EVENT_PING;
  }

  function hasFuelLeft(body) {
    for (const site of body.sites) if (site.kind === 'fuel' && site.left > 0 && ship.fuel < SHIP.fuel - 1) return true;
    return false;
  }

  function hintFor(body) {
    let salvage = 0;
    let fuel = false;
    for (const site of body.sites) {
      if (site.kind === 'salvage') salvage += site.left;
      if (site.kind === 'fuel' && site.left > 0) fuel = true;
    }
    const metal = salvage >= 40 ? 'Rich metal' : salvage >= 20 ? 'Metal' : salvage > 0 ? 'Trace metal' : 'No metal';
    return fuel ? `${metal} + ice` : metal;
  }

  function revealDerelict(how) {
    const d = state.derelict;
    if (d.revealed) return 0;
    d.revealed = true;
    d.flash = 1.5;
    if (how === 'beacon') {
      addLog(`Beacon decoded: the freighter ${d.name} is in a tight orbit of ${WELL.name}. 50+ units aboard.`, LOG_FIND);
      toast('SIGNAL DECODED', `${d.name} located`, `A wreck orbiting ${WELL.name}. Rich, and risky.`, LOG_FIND);
    } else if (how === 'ping') {
      addLog(`Ping echo: a hull drifting close to ${WELL.name}. Marked on the map.`, LOG_FIND);
      toast('UNKNOWN ECHO', 'Wreck near the Hollow Star', 'Marked on your map.', LOG_FIND);
    } else {
      addLog(`Visual contact: a dead freighter, the ${d.name}, skimming ${WELL.name}.`, LOG_FIND);
      toast('VISUAL CONTACT', d.name, 'A dead freighter in a deadly orbit.', LOG_FIND);
    }
    return EVENT_SIGNAL;
  }

  function resolveSurvey(body) {
    let ev = EVENT_DISCOVERY;
    const first = !body.surveyed;
    if (first) {
      body.surveyed = true;
      state.stats.surveyed += body.derelict ? 0 : 1;
      if (body.derelict) state.stats.derelict = true;
      state.stats.route.push(body.name);
    }
    body.flash = 1.2;
    ring(body.x, body.y, body.r + 160, 260, '#ffe08a');
    burst(body.x, body.y, 26, 180, body.color);
    let gotSalvage = 0;
    let gotFuel = 0;
    const lines = [];
    for (const site of body.sites) {
      const newFind = !site.found;
      if (newFind) {
        site.found = true;
        state.stats.discoveries += 1;
      }
      if (site.kind === 'beacon') {
        if (newFind) ev |= revealDerelict('beacon');
        continue;
      }
      if (site.left <= 0) continue;
      if (site.kind === 'salvage') {
        const take = Math.min(site.left, SHIP.hold - ship.cargo);
        site.left -= take;
        ship.cargo += take;
        gotSalvage += take;
        state.stats.collected += take;
        const rest = site.left > 0 ? ` (${site.left} left: hold full)` : '';
        if (newFind || take > 0) {
          addLog(`${body.name}: ${site.name}. +${take} salvage${rest}.`, LOG_FIND);
          lines.push({ name: site.name, detail: `+${take} salvage${rest}`, kind: LOG_FIND });
        }
      } else if (site.kind === 'fuel') {
        const add = Math.min(site.left, SHIP.fuel - ship.fuel);
        const added = Math.floor(add);
        site.left -= added;
        ship.fuel = Math.min(SHIP.fuel, ship.fuel + added);
        gotFuel += added;
        if (newFind || added > 0) {
          const rest = site.left > 0 ? ` (${site.left} left)` : '';
          addLog(`${body.name}: ${site.name}. +${added} fuel${rest}.`, LOG_FUEL);
          lines.push({ name: site.name, detail: `+${added} fuel${rest}`, kind: LOG_FUEL });
        }
      }
    }
    if (gotFuel > 0) ev |= EVENT_FUEL;
    for (const line of lines) toast(first ? 'DISCOVERY' : 'RECOVERED', line.name, line.detail, line.kind);
    if (lines.length === 0) say(`${body.name}: nothing more you can carry.`, LOG_INFO);
    body.depleted = !hasLeft(body) && !body.sites.some((s) => s.kind === 'fuel' && s.left > 0);
    body.hint = hintFor(body);
    if (ship.cargo >= SHIP.hold && !state.flags.holdFull) {
      state.flags.holdFull = true;
      addLog('Hold full. Haul it home to Kanjul Station.', LOG_WARN);
    }
    if (gotSalvage === 0 && gotFuel === 0 && !(ev & EVENT_SIGNAL) && lines.length === 0) ev &= ~EVENT_DISCOVERY;
    return ev;
  }

  function updateScan(dt) {
    const scan = state.scan;
    if (!scan.active) return 0;
    scan.t += dt;
    if (scan.kind === 'ping') {
      scan.radius = (scan.t / scan.duration) * SCAN.pingRange;
      let ev = 0;
      for (const body of state.targets) {
        if (body.surveyed) continue;
        const d = Math.hypot(body.x - scan.x, body.y - scan.y);
        if (d > scan.radius) continue;
        if (body.derelict) {
          if (!body.revealed) {
            ev |= revealDerelict('ping');
            scan.hits += 1;
          }
          continue;
        }
        if (body.hint === null) {
          body.hint = hintFor(body);
          body.flash = 0.8;
          scan.hits += 1;
          addLog(`Ping: ${body.name} answers. ${body.hint} (${formatDistance(d)}).`, LOG_INFO);
        }
      }
      if (scan.t >= scan.duration) {
        scan.active = false;
        if (scan.hits === 0) say('Ping: no new echoes within range.', LOG_INFO);
      }
      return ev;
    }
    const body = scan.target;
    if (ship.inStorm) {
      scan.active = false;
      say('Lock lost: ion storm interference.', LOG_WARN);
      return EVENT_DENIED;
    }
    if (distTo(body) > body.range + SCAN.slack) {
      scan.active = false;
      say(`Lock lost: drifted out of range of ${body.name}.`, LOG_WARN);
      return EVENT_DENIED;
    }
    if (scan.t >= scan.duration) {
      scan.active = false;
      return resolveSurvey(body);
    }
    return 0;
  }

  // ---- docking ----

  function dock() {
    ship.docked = true;
    ship.canDock = false;
    ship.vx = 0;
    ship.vy = 0;
    ship.unloadTimer = ship.cargo > 0 ? STATION.unloadSeconds : 0;
    state.scan.active = false;
    const port = dockPort();
    ship.x = port.x;
    ship.y = port.y;
    ring(STATION.x, STATION.y, STATION.dockRange, 220, '#7fe0c4');
    if (state.stats.route[state.stats.route.length - 1] !== STATION.short) state.stats.route.push(STATION.short);
    addLog(ship.cargo > 0 ? `Docked at Kanjul. Unloading ${ship.cargo} units.` : 'Docked at Kanjul. Refuelling.', LOG_INFO);
    return EVENT_DOCK;
  }

  function updateDocked(dt, wantsLaunch, ix, iy) {
    let ev = 0;
    if (ship.unloadTimer > 0) {
      ship.unloadTimer -= dt;
      if (ship.unloadTimer <= 0) {
        ship.unloadTimer = 0;
        const amount = ship.cargo;
        state.delivered += amount;
        ship.cargo = 0;
        state.flags.holdFull = false;
        state.stats.trips += 1;
        addLog(`Delivered ${amount} units. ${Math.min(state.delivered, MISSION.goal)} / ${MISSION.goal} for the contract.`, LOG_DELIVER);
        toast('DELIVERED', `+${amount} units to Kanjul`, `${Math.min(state.delivered, MISSION.goal)} of ${MISSION.goal} delivered`, LOG_DELIVER);
        burst(STATION.x, STATION.y, 30, 200, '#6ee7a0');
        ev |= EVENT_DELIVER;
        if (state.delivered >= MISSION.goal) return ev | finish(OUTCOME_WIN);
      }
      return ev;
    }
    if (ship.fuel < SHIP.fuel) {
      ship.fuel = Math.min(SHIP.fuel, ship.fuel + STATION.refuelPerSecond * dt);
      if (fx() < 0.3) spawnParticle(ship.x, ship.y, (fx() - 0.5) * 30, (fx() - 0.5) * 30, 0.5, 1.5, '#4fd1e8');
    }
    if (wantsLaunch) {
      ship.docked = false;
      ship.vx = ix * 70;
      ship.vy = iy * 70;
      if (ship.fuel < SHIP.fuel - 1) addLog(`Launched early with ${Math.floor(ship.fuel)} fuel.`, LOG_INFO);
      ev |= EVENT_UNDOCK;
    }
    return ev;
  }

  // ---- the end ----

  function finish(outcome) {
    state.outcome = outcome;
    state.scan.active = false;
    ship.thrusting = false;
    ship.braking = false;
    const s = state.stats;
    if (outcome === OUTCOME_WIN) {
      state.score = state.delivered * 10 + Math.floor(state.clock) * 5 + Math.floor(ship.fuel) * 3 + s.discoveries * 20;
      state.grade = state.score >= 2450 ? 'S' : state.score >= 2150 ? 'A' : state.score >= 1800 ? 'B' : 'C';
      addLog(`Contract complete with ${formatClock(state.clock)} on the clock.`, LOG_DELIVER);
      return EVENT_WIN;
    }
    state.score = Math.min(state.delivered, MISSION.goal) * 10 + s.discoveries * 20;
    state.grade = '';
    if (outcome === OUTCOME_CLOCK) addLog('Mission clock expired. The contract goes to another crew.', LOG_WARN);
    else if (outcome === OUTCOME_ADRIFT) addLog('Tanks dry and drifting. Distress beacon lit.', LOG_WARN);
    else addLog(`Hull lost to ${WELL.name}.`, LOG_WARN);
    burst(ship.x, ship.y, 40, 260, outcome === OUTCOME_WELL ? '#ff5a3c' : '#9fb3d9');
    return EVENT_LOSE;
  }

  // ---- the context line under the HUD ----

  function updatePrompt() {
    const p = state.prompt;
    p.kind = LOG_INFO;
    if (state.outcome) {
      p.text = '';
      return;
    }
    if (ship.docked) {
      if (ship.unloadTimer > 0) p.text = 'Unloading cargo…';
      else if (ship.fuel < SHIP.fuel - 0.5) p.text = `Refuelling ${Math.floor(ship.fuel)} / ${SHIP.fuel}. Thrust to launch (leaving early saves time).`;
      else p.text = 'Tanks full. Thrust in any direction to launch.';
      p.kind = LOG_DELIVER;
      return;
    }
    if (state.scan.active && state.scan.kind === 'lock') {
      p.text = `Scanning ${state.scan.target.name}… hold steady`;
      p.kind = LOG_FIND;
      return;
    }
    if (ship.inStorm) {
      p.text = 'ION STORM: fuel burn ×2, scanner blind. Get clear.';
      p.kind = LOG_WARN;
      return;
    }
    const body = bodyInRange();
    if (body) {
      const speed = Math.hypot(ship.vx, ship.vy);
      if (body.depleted) p.text = `${body.name} is stripped.`;
      else if (speed > SCAN.maxSpeed) {
        p.text = `Slow to scan ${body.name}: ${Math.round(speed)} → ${SCAN.maxSpeed}  (Shift / Space brakes)`;
        p.kind = LOG_WARN;
      } else {
        p.text = `E or click: ${body.surveyed ? 'recover more from' : 'scan'} ${body.name}`;
        p.kind = LOG_FIND;
      }
      return;
    }
    if (ship.cargo >= SHIP.hold) {
      p.text = 'Hold full: return to Kanjul Station.';
      p.kind = LOG_WARN;
      return;
    }
    if (ship.fuel <= 0) {
      p.text = 'Tanks dry: drifting…';
      p.kind = LOG_WARN;
      return;
    }
    p.text = state.pingCooldown > 0 ? '' : 'E or click in open space: long-range ping';
  }

  function fuelSiteInReach() {
    const body = bodyInRange();
    return body !== null && body.sites.some((s) => s.kind === 'fuel' && s.left > 0);
  }

  /**
   * One fixed step. (ix, iy) is the thrust direction (length 0 to 1; screen axes), `brake` is held
   * retro-thrust, `scanPressed` a one-shot scan press.
   */
  function step(dt, ix, iy, brake, scanPressed) {
    let ev = 0;
    updateFx(dt);
    if (state.outcome) return 0;
    state.time += dt;
    state.clock = Math.max(0, MISSION.seconds - state.time);

    // weather
    const storm = state.storm;
    if (!storm.warned && state.time >= MISSION.stormWarn) {
      storm.warned = true;
      addLog(`Forecast: an ion storm will form near Vey's Reach in ${MISSION.stormAt - MISSION.stormWarn} s and drift toward the Hollow Star.`, LOG_WARN);
      ev |= EVENT_WARN;
    }
    if (!storm.active && state.time >= MISSION.stormAt) {
      storm.active = true;
      storm.x = storm.planned.x;
      storm.y = storm.planned.y;
      storm.vx = storm.planned.vx;
      storm.vy = storm.planned.vy;
      addLog('Ion storm formed. Inside it, burns cost double and scanners go blind.', LOG_WARN);
      toast('ION STORM', 'Storm front forming', 'Burns cost double inside. Scanners blind.', LOG_WARN);
      ev |= EVENT_STORM;
    }
    if (storm.active) {
      storm.age += dt;
      storm.x += storm.vx * dt;
      storm.y += storm.vy * dt;
    }
    const wasInStorm = ship.inStorm;
    ship.inStorm = storm.active && Math.hypot(ship.x - storm.x, ship.y - storm.y) < storm.radius;
    if (ship.inStorm && !wasInStorm) {
      addLog('Entered the ion storm.', LOG_WARN);
      ev |= EVENT_WARN;
    }

    let mag = Math.hypot(ix, iy);
    if (mag > 1) {
      ix /= mag;
      iy /= mag;
      mag = 1;
    }

    if (ship.docked) {
      ship.thrusting = false;
      ship.braking = false;
      ev |= updateDocked(dt, mag > 0.05 && ship.unloadTimer <= 0, mag > 0 ? ix / mag : 1, mag > 0 ? iy / mag : 0);
      if (state.outcome) {
        updatePrompt();
        return ev;
      }
      if (ship.docked) {
        if (scanPressed) ev |= tryScan();
        state.pingCooldown = Math.max(0, state.pingCooldown - dt);
        ev |= checkClock();
        updatePrompt();
        return ev;
      }
    }

    // engines
    const burnMul = ship.inStorm ? STORM.fuelFactor : 1;
    ship.thrusting = mag > 0.05 && ship.fuel > 0;
    ship.thrustX = 0;
    ship.thrustY = 0;
    if (ship.thrusting) {
      ship.vx += ix * SHIP.accel * dt;
      ship.vy += iy * SHIP.accel * dt;
      const used = Math.min(ship.fuel, SHIP.burn * mag * burnMul * dt);
      ship.fuel -= used;
      state.stats.fuelBurned += used;
      ship.thrustX = ix;
      ship.thrustY = iy;
      const target = Math.atan2(iy, ix);
      let diff = target - ship.angle;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      ship.angle += Math.max(-SHIP.turnRate * dt, Math.min(SHIP.turnRate * dt, diff));
      const bx = ship.x - Math.cos(ship.angle) * 16;
      const by = ship.y - Math.sin(ship.angle) * 16;
      for (let k = 0; k < 2; k += 1) {
        const spread = (fx() - 0.5) * 0.6;
        const sp = 140 + fx() * 120;
        const a = ship.angle + Math.PI + spread;
        spawnParticle(bx, by, ship.vx + Math.cos(a) * sp, ship.vy + Math.sin(a) * sp, 0.25 + fx() * 0.35, 2 + fx() * 2.5, fx() < 0.4 ? '#fff1c1' : '#ffb347');
      }
    }
    let speed = Math.hypot(ship.vx, ship.vy);
    ship.braking = Boolean(brake) && !ship.thrusting && ship.fuel > 0 && speed > 1;
    if (ship.braking) {
      const dv = Math.min(speed, SHIP.brakeAccel * dt);
      ship.vx -= (ship.vx / speed) * dv;
      ship.vy -= (ship.vy / speed) * dv;
      const used = Math.min(ship.fuel, dv * FUEL_PER_SPEED * burnMul);
      ship.fuel -= used;
      state.stats.fuelBurned += used;
      if (fx() < 0.7) {
        const a = Math.atan2(ship.vy, ship.vx) + (fx() - 0.5) * 0.8;
        spawnParticle(ship.x + Math.cos(a) * 12, ship.y + Math.sin(a) * 12, ship.vx + Math.cos(a) * 90, ship.vy + Math.sin(a) * 90, 0.25, 1.8, '#cfe8ff');
      }
    }
    if (ship.fuel < 0.0001) ship.fuel = 0;

    // forces
    gravityAt(ship.x, ship.y, gravity);
    ship.vx += gravity.x * dt;
    ship.vy += gravity.y * dt;
    if (ship.inStorm) {
      ship.vx += (random() - 0.5) * 2 * STORM.buffet * dt;
      ship.vy += (random() - 0.5) * 2 * STORM.buffet * dt;
    }
    ship.vx *= 1 - SHIP.drag * dt;
    ship.vy *= 1 - SHIP.drag * dt;
    if (ship.x < WORLD.edge) ship.vx += WORLD.edgePush * dt;
    if (ship.x > WORLD.width - WORLD.edge) ship.vx -= WORLD.edgePush * dt;
    if (ship.y < WORLD.edge) ship.vy += WORLD.edgePush * dt;
    if (ship.y > WORLD.height - WORLD.edge) ship.vy -= WORLD.edgePush * dt;
    speed = Math.hypot(ship.vx, ship.vy);
    if (speed > SHIP.maxSpeed) {
      ship.vx *= SHIP.maxSpeed / speed;
      ship.vy *= SHIP.maxSpeed / speed;
      speed = SHIP.maxSpeed;
    }
    ship.x += ship.vx * dt;
    ship.y += ship.vy * dt;

    // planets are solid: a soft bounce that bleeds speed
    for (const body of state.planets) {
      const dx = ship.x - body.x;
      const dy = ship.y - body.y;
      const d = Math.hypot(dx, dy);
      const min = body.r + SHIP.radius;
      if (d < min && d > 0) {
        const nx = dx / d;
        const ny = dy / d;
        ship.x = body.x + nx * min;
        ship.y = body.y + ny * min;
        const vn = ship.vx * nx + ship.vy * ny;
        if (vn < 0) {
          ship.vx -= 1.5 * vn * nx;
          ship.vy -= 1.5 * vn * ny;
          ship.vx *= 0.7;
          ship.vy *= 0.7;
          if (vn < -60) {
            burst(ship.x - nx * SHIP.radius, ship.y - ny * SHIP.radius, 8, 90, '#c9c3b5');
            say(`Scraped ${body.name}'s atmosphere.`, LOG_WARN);
          }
        }
      }
    }

    // the Hollow Star
    const wd = Math.hypot(ship.x - WELL.x, ship.y - WELL.y);
    state.stats.closest = Math.min(state.stats.closest, wd);
    if (wd < WELL.core + 6) {
      ev |= finish(OUTCOME_WELL);
      updatePrompt();
      return ev;
    }

    // the derelict can be found by flying close enough to see it
    if (!state.derelict.revealed && distTo(state.derelict) < DERELICT.revealRange) ev |= revealDerelict('sight');

    // the dock
    const sd = Math.hypot(ship.x - STATION.x, ship.y - STATION.y);
    if (sd > STATION.dockRange + 10) ship.canDock = true;
    if (ship.canDock && sd < STATION.dockRange && speed < STATION.dockSpeed) ev |= dock();
    else if (ship.canDock && sd < STATION.dockRange && speed >= STATION.dockSpeed && state.message.timer <= 0) say(`Too fast to dock: ${Math.round(speed)} > ${STATION.dockSpeed}.`, LOG_WARN);

    // scanner
    state.pingCooldown = Math.max(0, state.pingCooldown - dt);
    if (scanPressed) ev |= tryScan();
    ev |= updateScan(dt);

    // warnings
    if (!state.flags.lowFuel && ship.fuel < SHIP.lowFuel && !ship.docked) {
      state.flags.lowFuel = true;
      addLog(`Fuel below ${SHIP.lowFuel}. Check the return estimate.`, LOG_WARN);
      ev |= EVENT_WARN;
    }
    if (ship.fuel >= SHIP.lowFuel + 10) state.flags.lowFuel = false;

    // adrift: no fuel, barely moving, nothing in reach to refuel from
    if (ship.fuel <= 0 && !ship.docked && speed < SHIP.adriftSpeed && !state.scan.active && !fuelSiteInReach()) {
      ship.adriftTimer += dt;
      if (ship.adriftTimer >= SHIP.adriftSeconds) {
        ev |= finish(OUTCOME_ADRIFT);
        updatePrompt();
        return ev;
      }
    } else ship.adriftTimer = 0;

    ev |= checkClock();
    updatePrompt();
    return ev;
  }

  function checkClock() {
    let ev = 0;
    if (!state.flags.minute && state.clock <= 60) {
      state.flags.minute = true;
      addLog('One minute left on the mission clock.', LOG_WARN);
      ev |= EVENT_WARN;
    }
    if (state.clock <= 0 && !state.outcome) ev |= finish(OUTCOME_CLOCK);
    return ev;
  }

  reset();
  return { state, reset, step, bodyInRange, returnEstimate };
}
