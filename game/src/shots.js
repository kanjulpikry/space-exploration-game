// The screenshot scenes behind ?shot=start|play|end (or 1|2|3). Each one plays the real rules forward
// from a fresh world, flown by a simple autopilot along a planned salvage route, so the frame is
// what a real run looks like and the same seed always gives the same frame. The same pilot is what
// the balance checks fly: it is a competent but unspectacular player.
import { DERELICT, SCREEN_OVER, SCREEN_PLAY, SCREEN_TITLE, SHIP, STATION, STEP, WELL } from './config.js';
import { gravityAt } from './world.js';

/** A careful route that wins: the near worlds and the wreck on trip one, Ilvar and Ashkel on trip two. */
export const WIN_ROUTE = [
  { go: 'brindle' },
  { go: 'teth' },
  { via: [3260, 1120] },
  { go: 'lantern' },
  { via: [3260, 1060] },
  { go: 'station' },
  { go: 'ilvar' },
  { go: 'ashkel' },
  { go: 'station' },
];

const CRUISE = 230;
const SCAN_SPEED = 100;
const MAX_WAIT = 12;
const LIMIT_SECONDS = 300;

export function createPilot(world, route, cruise = CRUISE) {
  const state = world.state;
  const g = { x: 0, y: 0 };
  let index = 0;
  let waiting = 0;
  let scanned = false;
  let sentScan = false;

  function target(id) {
    if (id === 'station') return null;
    return state.targets.find((b) => b.id === id);
  }

  function steer(tx, ty, speedCap, brakeFor) {
    const ship = state.ship;
    const dx = tx - ship.x;
    const dy = ty - ship.y;
    const dist = Math.hypot(dx, dy) || 1;
    const vdes = brakeFor ? Math.min(speedCap, Math.sqrt(2 * SHIP.accel * 0.55 * Math.max(0, dist - 6))) : speedCap;
    gravityAt(ship.x, ship.y, g);
    const dvx = (dx / dist) * vdes - ship.vx - g.x * 0.25;
    const dvy = (dy / dist) * vdes - ship.vy - g.y * 0.25;
    const m = Math.hypot(dvx, dvy);
    if (m < 6) return [0, 0];
    const s = Math.min(1, m / 30);
    return [(dvx / m) * s, (dvy / m) * s];
  }

  /** The input for this step: [ix, iy, brake, scan]. */
  return function fly() {
    const ship = state.ship;
    if (index >= route.length) return [0, 0, false, false];
    const leg = route[index];
    if (leg.via) {
      if (Math.hypot(leg.via[0] - ship.x, leg.via[1] - ship.y) < 160) {
        index += 1;
        return fly();
      }
      const [ix, iy] = steer(leg.via[0], leg.via[1], cruise, false);
      return [ix, iy, false, false];
    }
    if (leg.go === 'station') {
      if (ship.docked) {
        if (ship.unloadTimer > 0 || ship.fuel < SHIP.fuel - 0.5 || state.outcome) return [0, 0, false, false];
        index += 1;
        return fly();
      }
      const [ix, iy] = steer(STATION.x, STATION.y, cruise, true);
      return [ix, iy, false, false];
    }
    if (ship.docked) {
      // launch toward the leg's target
      const body = target(leg.go);
      const dx = body.x - ship.x;
      const dy = body.y - ship.y;
      const d = Math.hypot(dx, dy);
      return [dx / d, dy / d, false, false];
    }
    const body = target(leg.go);
    if (scanned) {
      scanned = false;
      sentScan = false;
      waiting = 0;
      index += 1;
      return fly();
    }
    let ax;
    let ay;
    if (body.derelict) {
      const ox = body.x - WELL.x;
      const oy = body.y - WELL.y;
      const od = Math.hypot(ox, oy);
      ax = body.x + (ox / od) * 60;
      ay = body.y + (oy / od) * 60;
    } else {
      const ox = ship.x - body.x;
      const oy = ship.y - body.y;
      const od = Math.hypot(ox, oy) || 1;
      ax = body.x + (ox / od) * (body.r + 70);
      ay = body.y + (oy / od) * (body.r + 70);
    }
    const [ix, iy] = steer(ax, ay, cruise, true);
    const speed = Math.hypot(ship.vx, ship.vy);
    const inRange = world.bodyInRange() === body;
    let scan = false;
    if (state.scan.active) {
      sentScan = true;
    } else if (sentScan) {
      scanned = true; // the scan we started has resolved (or was refused)
    } else if (inRange && speed < SCAN_SPEED) {
      waiting += STEP;
      if (!ship.inStorm) scan = true;
      if (waiting > MAX_WAIT) scanned = true;
    }
    if (body.derelict && body.id === DERELICT.id && !body.revealed) scan = false;
    return [ix, iy, false, scan];
  };
}

/** Fly `route` until the mission ends (or `until` says stop); returns the world's state. */
export function flyRoute(world, route, until) {
  const pilot = createPilot(world, route);
  for (let i = 0; i < LIMIT_SECONDS / STEP; i += 1) {
    const [ix, iy, brake, scan] = pilot();
    world.step(STEP, ix, iy, brake, scan);
    if (world.state.outcome) break;
    if (until && until(world.state)) break;
  }
  return world.state;
}

/**
 * Set `world` to the named scene and return the screen to draw over it, the best score to show and
 * the animation time. start (or 1): the title over the sector; play (or 2): mid-flight just after a
 * discovery; end (or 3): a finished, won contract.
 */
export function stageShot(name, world) {
  world.reset();
  if (name === 'play' || name === '2') {
    let after = -1;
    flyRoute(world, WIN_ROUTE, (state) => {
      if (after < 0 && state.derelict.revealed) after = state.time;
      return after >= 0 && state.time - after > 1.1;
    });
    return { screen: SCREEN_PLAY, best: 0, time: world.state.time };
  }
  if (name === 'end' || name === '3') {
    flyRoute(world, WIN_ROUTE);
    // let the last bursts settle a moment, as they would behind the panel
    for (let i = 0; i < 30; i += 1) world.step(STEP, 0, 0, false, false);
    return { screen: SCREEN_OVER, best: world.state.score, time: world.state.time };
  }
  return { screen: SCREEN_TITLE, best: 0, time: 7 };
}
