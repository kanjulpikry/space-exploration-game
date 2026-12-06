// Drawing only: the world's state and the current screen in, pixels out. The 1280x720 view is
// scaled to fit the window and centred; inside it the camera follows the ship (leading a little
// along its drift) over a parallax starfield. Then the HUD (gauges, clock, minimap, discovery log,
// context prompt, discovery cards) and, on the title, pause and end screens, a panel.
import {
  DERELICT, FIELD, FONT, MISSION, PALETTE, SCAN, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE,
  SHIP, STATION, WELL, WORLD,
} from './config.js';
import { createRandom } from './random.js';
import {
  formatClock, formatDistance, gravityAt, LOG_DELIVER, LOG_FIND, LOG_FUEL, LOG_INFO, LOG_WARN,
  OUTCOME_ADRIFT, OUTCOME_CLOCK, OUTCOME_WELL, OUTCOME_WIN,
} from './world.js';

export { SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE };

const KIND_COLOR = {
  [LOG_INFO]: PALETTE.info,
  [LOG_FIND]: PALETTE.find,
  [LOG_FUEL]: PALETTE.fuel,
  [LOG_WARN]: PALETTE.warn,
  [LOG_DELIVER]: PALETTE.deliver,
};

const TILE = { w: 1600, h: 1000 };
const LAYERS = [
  { parallax: 0.12, count: 170, size: 1.0, alpha: 0.45 },
  { parallax: 0.3, count: 110, size: 1.5, alpha: 0.7 },
  { parallax: 0.6, count: 55, size: 2.1, alpha: 0.95 },
];
const MINI = { w: 252, x: FIELD.width - 16 - 252, y: 16 };
MINI.scale = MINI.w / WORLD.width;
MINI.h = Math.round(WORLD.height * MINI.scale);
const LOG = { x: MINI.x, y: MINI.y + MINI.h + 12, w: MINI.w, lines: 11, line: 17 };
const NO_RETURN = Math.sqrt(WELL.strength / SHIP.accel);
const STAR_TINTS = ['#ffffff', '#cfe0ff', '#ffe9c9', '#d8f3ff'];

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const view = { scale: 1, x: 0, y: 0 };
  const cam = { x: 0, y: 0 };
  const g = { x: 0, y: 0 };
  const estimate = { fuel: 0, seconds: 0, distance: 0 };

  // ---- generated once: stars, nebulae, the storm's cloud ----
  const rand = createRandom(20261204);
  const layers = LAYERS.map((layer) => {
    const stars = [];
    for (let i = 0; i < layer.count; i += 1) {
      stars.push({
        x: rand() * TILE.w, y: rand() * TILE.h, s: layer.size * (0.6 + rand() * 0.8),
        c: STAR_TINTS[Math.floor(rand() * STAR_TINTS.length)], tw: rand() * Math.PI * 2,
      });
    }
    return { ...layer, stars };
  });

  function blobCanvas(size, stops) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const x = c.getContext('2d');
    const gr = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    for (const [at, color] of stops) gr.addColorStop(at, color);
    x.fillStyle = gr;
    x.fillRect(0, 0, size, size);
    return c;
  }
  const nebulae = [
    { x: 1500, y: 700, s: 1300, img: blobCanvas(256, [[0, 'rgba(70,90,190,0.22)'], [1, 'rgba(70,90,190,0)']]) },
    { x: 3300, y: 2500, s: 1500, img: blobCanvas(256, [[0, 'rgba(160,60,120,0.18)'], [1, 'rgba(160,60,120,0)']]) },
    { x: 4300, y: 900, s: 1200, img: blobCanvas(256, [[0, 'rgba(90,60,170,0.2)'], [1, 'rgba(90,60,170,0)']]) },
    { x: 600, y: 2600, s: 1100, img: blobCanvas(256, [[0, 'rgba(40,130,140,0.16)'], [1, 'rgba(40,130,140,0)']]) },
    { x: 2600, y: 1500, s: 1600, img: blobCanvas(256, [[0, 'rgba(200,80,50,0.10)'], [1, 'rgba(200,80,50,0)']]) },
  ];
  const stormImg = (() => {
    const size = 512;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const x = c.getContext('2d');
    const r = createRandom(77);
    for (let i = 0; i < 46; i += 1) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * size * 0.32;
      const px = size / 2 + Math.cos(a) * d;
      const py = size / 2 + Math.sin(a) * d;
      const rad = size * (0.08 + r() * 0.14);
      const gr = x.createRadialGradient(px, py, 0, px, py, rad);
      const hue = r() < 0.5 ? '142,123,255' : '90,170,255';
      gr.addColorStop(0, `rgba(${hue},0.20)`);
      gr.addColorStop(1, `rgba(${hue},0)`);
      x.fillStyle = gr;
      x.fillRect(0, 0, size, size);
    }
    return c;
  })();

  function resize() {
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * ratio);
    const height = Math.round(window.innerHeight * ratio);
    canvas.width = width;
    canvas.height = height;
    view.scale = Math.min(width / FIELD.width, height / FIELD.height);
    view.x = (width - FIELD.width * view.scale) / 2;
    view.y = (height - FIELD.height * view.scale) / 2;
  }

  // ---- small helpers ----
  const fonts = new Map();
  function font(size, weight) {
    const key = `${weight || 400}-${size}`;
    if (!fonts.has(key)) fonts.set(key, `${weight || 400} ${size}px ${FONT}`);
    return fonts.get(key);
  }
  function text(value, x, y, size, color, align, weight) {
    ctx.font = font(size, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align || 'left';
    ctx.fillText(value, x, y);
  }
  function measure(value, size, weight) {
    ctx.font = font(size, weight);
    return ctx.measureText(value).width;
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function panel(x, y, w, h, edge) {
    roundRect(x, y, w, h, 10);
    ctx.fillStyle = PALETTE.panel;
    ctx.fill();
    ctx.strokeStyle = edge || PALETTE.panelEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  function wrap(value, size, width, weight) {
    const words = value.split(' ');
    const lines = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, size, weight) > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  }
  function circle(x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }

  // ---- the backdrop ----
  function drawStars(t) {
    ctx.fillStyle = PALETTE.space;
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);
    for (const n of nebulae) {
      const sx = (n.x - cam.x) * 0.55 + FIELD.width / 2;
      const sy = (n.y - cam.y) * 0.55 + FIELD.height / 2;
      if (sx + n.s < 0 || sx - n.s > FIELD.width || sy + n.s < 0 || sy - n.s > FIELD.height) continue;
      ctx.drawImage(n.img, sx - n.s / 2, sy - n.s / 2, n.s, n.s);
    }
    for (const layer of layers) {
      const ox = ((-cam.x * layer.parallax) % TILE.w + TILE.w) % TILE.w;
      const oy = ((-cam.y * layer.parallax) % TILE.h + TILE.h) % TILE.h;
      for (const star of layer.stars) {
        let x = star.x + ox;
        let y = star.y + oy;
        if (x > TILE.w) x -= TILE.w;
        if (y > TILE.h) y -= TILE.h;
        const a = layer.alpha * (0.75 + 0.25 * Math.sin(t * 1.7 + star.tw));
        ctx.globalAlpha = a;
        ctx.fillStyle = star.c;
        for (let tx = x - TILE.w; tx < FIELD.width; tx += TILE.w) {
          if (tx < -4) continue;
          for (let ty = y - TILE.h; ty < FIELD.height; ty += TILE.h) {
            if (ty < -4) continue;
            ctx.fillRect(tx, ty, star.s, star.s);
          }
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  function onScreen(x, y, r) {
    return x + r > cam.x - FIELD.width / 2 && x - r < cam.x + FIELD.width / 2 && y + r > cam.y - FIELD.height / 2 && y - r < cam.y + FIELD.height / 2;
  }

  // ---- world objects ----
  function drawBorder() {
    ctx.save();
    ctx.strokeStyle = 'rgba(120,150,210,0.18)';
    ctx.setLineDash([10, 14]);
    ctx.lineWidth = 2;
    ctx.strokeRect(WORLD.edge, WORLD.edge, WORLD.width - WORLD.edge * 2, WORLD.height - WORLD.edge * 2);
    ctx.restore();
  }

  function drawWell(t) {
    if (!onScreen(WELL.x, WELL.y, 420)) return;
    const gr = ctx.createRadialGradient(WELL.x, WELL.y, WELL.core * 0.8, WELL.x, WELL.y, 380);
    gr.addColorStop(0, 'rgba(255,90,60,0.55)');
    gr.addColorStop(0.25, 'rgba(255,70,40,0.18)');
    gr.addColorStop(1, 'rgba(255,60,30,0)');
    ctx.fillStyle = gr;
    circle(WELL.x, WELL.y, 380);
    ctx.fill();
    ctx.save();
    ctx.translate(WELL.x, WELL.y);
    for (let i = 0; i < 7; i += 1) {
      const r = WELL.core + 14 + i * 13;
      const spin = t * (1.6 - i * 0.15) + i * 1.3;
      ctx.strokeStyle = `rgba(255,${140 + i * 12},${70 + i * 10},${0.55 - i * 0.06})`;
      ctx.lineWidth = 3 - i * 0.25;
      ctx.beginPath();
      ctx.arc(0, 0, r, spin, spin + 2.2 + (i % 3) * 0.5);
      ctx.stroke();
    }
    ctx.setLineDash([6, 10]);
    ctx.strokeStyle = 'rgba(255,90,60,0.45)';
    ctx.lineWidth = 1.5;
    circle(0, 0, NO_RETURN);
    ctx.stroke();
    ctx.setLineDash([]);
    circle(0, 0, WELL.core);
    ctx.fillStyle = '#000000';
    ctx.fill();
    ctx.strokeStyle = '#ff7a4d';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.restore();
    text('THE HOLLOW STAR', WELL.x, WELL.y - NO_RETURN - 14, 14, '#ff9a7a', 'center', 600);
    text('engines lose inside the dashed ring', WELL.x, WELL.y - NO_RETURN + 4, 11, 'rgba(255,154,122,0.7)', 'center');
  }

  function drawStorm(state, t) {
    const storm = state.storm;
    if (!storm.active || !onScreen(storm.x, storm.y, storm.radius + 60)) return;
    const pulse = 0.85 + 0.15 * Math.sin(t * 2.3);
    const grow = Math.min(1, storm.age / 3);
    const r = storm.radius * grow;
    ctx.save();
    ctx.translate(storm.x, storm.y);
    ctx.globalAlpha = pulse * grow;
    ctx.rotate(t * 0.08);
    ctx.drawImage(stormImg, -r * 1.25, -r * 1.25, r * 2.5, r * 2.5);
    ctx.rotate(-t * 0.19);
    ctx.drawImage(stormImg, -r, -r, r * 2, r * 2);
    ctx.globalAlpha = 1;
    ctx.setLineDash([4, 12]);
    ctx.strokeStyle = 'rgba(142,123,255,0.5)';
    ctx.lineWidth = 2;
    ctx.rotate(t * 0.11);
    circle(0, 0, r);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    // a lightning fork, flickering on and off
    const beat = Math.floor(t * 3);
    if (beat % 3 === 0) {
      const lr = createRandom(beat * 7919 + 13);
      let x = storm.x + (lr() - 0.5) * r;
      let y = storm.y + (lr() - 0.5) * r;
      ctx.strokeStyle = 'rgba(210,200,255,0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let i = 0; i < 6; i += 1) {
        x += (lr() - 0.5) * 70;
        y += (lr() - 0.3) * 50;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    text('ION STORM', storm.x, storm.y - r - 12, 15, '#b8acff', 'center', 700);
  }

  function drawStation(state, t) {
    if (!onScreen(STATION.x, STATION.y, STATION.dockRange + 40)) return;
    const ship = state.ship;
    ctx.save();
    ctx.translate(STATION.x, STATION.y);
    const pulse = ship.cargo > 0 && !ship.docked ? 0.5 + 0.5 * Math.sin(t * 4) : 0.3;
    ctx.setLineDash([8, 10]);
    ctx.lineDashOffset = -t * 12;
    ctx.strokeStyle = `rgba(127,224,196,${0.25 + pulse * 0.4})`;
    ctx.lineWidth = 2;
    circle(0, 0, STATION.dockRange);
    ctx.stroke();
    ctx.setLineDash([]);
    // solar wings
    ctx.fillStyle = '#2b4f7a';
    ctx.strokeStyle = '#6f9fd8';
    ctx.lineWidth = 1;
    for (const s of [-1, 1]) {
      ctx.fillRect(-14, s * 62, 28, s * 46);
      ctx.strokeRect(-14, s * 62, 28, s * 46);
    }
    // rotating habitat ring
    ctx.rotate(t * 0.25);
    ctx.strokeStyle = '#9fb3d9';
    ctx.lineWidth = 7;
    circle(0, 0, 46);
    ctx.stroke();
    ctx.strokeStyle = '#3c4a66';
    ctx.lineWidth = 3;
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 20, Math.sin(a) * 20);
      ctx.lineTo(Math.cos(a) * 43, Math.sin(a) * 43);
      ctx.stroke();
      ctx.fillStyle = Math.floor(t * 2 + i) % 3 === 0 ? '#ffe08a' : '#58698c';
      ctx.fillRect(Math.cos(a) * 46 - 3, Math.sin(a) * 46 - 3, 6, 6);
    }
    ctx.rotate(-t * 0.25);
    circle(0, 0, 22);
    ctx.fillStyle = '#d7e2f2';
    ctx.fill();
    circle(0, 0, 9);
    ctx.fillStyle = PALETTE.station;
    ctx.fill();
    // docking arm toward the port
    ctx.fillStyle = '#9fb3d9';
    ctx.fillRect(22, -4, STATION.radius + 8 - 22, 8);
    ctx.fillStyle = Math.floor(t * 2.5) % 2 === 0 ? '#6ee7a0' : '#2a5a44';
    ctx.fillRect(STATION.radius + 4, -9, 4, 4);
    ctx.fillRect(STATION.radius + 4, 5, 4, 4);
    ctx.restore();
    text('KANJUL STATION', STATION.x, STATION.y - STATION.dockRange - 12, 15, PALETTE.station, 'center', 700);
    if (!ship.docked) text(ship.cargo > 0 ? `fly in slowly to deliver ${ship.cargo}` : 'dock: refuel', STATION.x, STATION.y - STATION.dockRange + 6, 12, 'rgba(127,224,196,0.8)', 'center');
  }

  function bodyStatus(body) {
    if (!body.surveyed) return body.hint ? { text: `◇ ${body.hint}`, color: '#cfe0ff' } : { text: '? unsurveyed', color: PALETTE.muted };
    if (body.depleted) return { text: '✓ stripped', color: PALETTE.dim };
    let left = 0;
    let fuel = 0;
    for (const s of body.sites) {
      if (s.kind === 'salvage') left += s.left;
      if (s.kind === 'fuel') fuel += s.left;
    }
    const parts = [];
    if (left > 0) parts.push(`${left} salvage left`);
    if (fuel > 0) parts.push(`${fuel} fuel left`);
    return { text: `✓ ${parts.join(' · ')}`, color: PALETTE.find };
  }

  function drawPlanet(state, body, t, inRange) {
    if (!onScreen(body.x, body.y, body.range + 60)) return;
    const ship = state.ship;
    const speed = Math.hypot(ship.vx, ship.vy);
    // scan range
    ctx.save();
    ctx.setLineDash([3, 9]);
    ctx.lineWidth = inRange ? 2 : 1;
    ctx.strokeStyle = inRange ? (speed > SCAN.maxSpeed ? 'rgba(255,180,90,0.7)' : 'rgba(242,201,76,0.75)') : body.depleted ? 'rgba(120,130,160,0.12)' : 'rgba(160,180,230,0.2)';
    circle(body.x, body.y, body.range);
    ctx.stroke();
    ctx.restore();
    // glow
    const glow = ctx.createRadialGradient(body.x, body.y, body.r * 0.9, body.x, body.y, body.r * 1.6);
    glow.addColorStop(0, `${body.color}55`);
    glow.addColorStop(1, `${body.color}00`);
    ctx.fillStyle = glow;
    circle(body.x, body.y, body.r * 1.6);
    ctx.fill();
    if (body.ring) {
      ctx.strokeStyle = `${body.color}99`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(body.x, body.y, body.r * 1.75, body.r * 0.45, -0.35, Math.PI, Math.PI * 2);
      ctx.stroke();
    }
    const gr = ctx.createRadialGradient(body.x - body.r * 0.4, body.y - body.r * 0.4, body.r * 0.1, body.x, body.y, body.r);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.18, body.color);
    gr.addColorStop(1, body.shade);
    ctx.fillStyle = gr;
    circle(body.x, body.y, body.r);
    ctx.fill();
    // surface bands, clipped to the disc
    ctx.save();
    circle(body.x, body.y, body.r);
    ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.lineWidth = body.r * 0.12;
    for (let i = -2; i <= 2; i += 1) {
      ctx.beginPath();
      ctx.ellipse(body.x, body.y + i * body.r * 0.36, body.r * 1.1, body.r * 0.16, 0.1, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    if (body.ring) {
      ctx.strokeStyle = `${body.color}cc`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(body.x, body.y, body.r * 1.75, body.r * 0.45, -0.35, 0, Math.PI);
      ctx.stroke();
    }
    if (body.flash > 0) {
      ctx.globalAlpha = Math.min(1, body.flash) * 0.6;
      ctx.fillStyle = '#fff6d8';
      circle(body.x, body.y, body.r + 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    text(body.name.toUpperCase(), body.x, body.y - body.r - 14, 15, PALETTE.text, 'center', 700);
    const status = bodyStatus(body);
    text(status.text, body.x, body.y + body.r + 22, 13, status.color, 'center', 600);
    void t;
  }

  function drawDerelict(state, t) {
    const d = state.derelict;
    const ship = state.ship;
    const near = Math.hypot(d.x - ship.x, d.y - ship.y) < DERELICT.revealRange * 1.3;
    if ((!d.revealed && !near) || !onScreen(d.x, d.y, d.range + 40)) return;
    ctx.save();
    if (d.revealed && !d.depleted) {
      ctx.setLineDash([3, 9]);
      ctx.strokeStyle = 'rgba(216,210,192,0.3)';
      circle(d.x, d.y, d.range);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.translate(d.x, d.y);
    ctx.rotate(t * 0.35);
    ctx.fillStyle = '#7d786c';
    ctx.strokeStyle = '#d8d2c0';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-26, -8);
    ctx.lineTo(4, -10);
    ctx.lineTo(10, -3);
    ctx.lineTo(2, 2);
    ctx.lineTo(-24, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(14, 1);
    ctx.lineTo(28, -2);
    ctx.lineTo(30, 8);
    ctx.lineTo(12, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (Math.floor(t * 1.5) % 2 === 0) {
      ctx.fillStyle = '#fff3c4';
      circle(-20, 0, 3);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,243,196,0.25)';
      circle(-20, 0, 10);
      ctx.fill();
    }
    ctx.restore();
    if (d.flash > 0) {
      ctx.strokeStyle = `rgba(255,240,190,${Math.min(1, d.flash)})`;
      ctx.lineWidth = 2;
      circle(d.x, d.y, 40 + (1 - Math.min(1, d.flash)) * 60);
      ctx.stroke();
    }
    text(d.revealed ? 'PALE LANTERN' : 'UNKNOWN WRECK', d.x, d.y - 46, 14, '#efe6cc', 'center', 700);
    const status = d.surveyed ? bodyStatus(d) : { text: 'derelict freighter · risky', color: '#d8d2c0' };
    text(status.text, d.x, d.y + 48, 12, status.color, 'center', 600);
  }

  function drawTrajectory(state) {
    const ship = state.ship;
    if (ship.docked || state.outcome) return;
    let x = ship.x;
    let y = ship.y;
    let vx = ship.vx;
    let vy = ship.vy;
    const dt = 1 / 15;
    let danger = false;
    for (let i = 1; i <= 45; i += 1) {
      gravityAt(x, y, g);
      vx = (vx + g.x * dt) * (1 - SHIP.drag * dt);
      vy = (vy + g.y * dt) * (1 - SHIP.drag * dt);
      x += vx * dt;
      y += vy * dt;
      if (Math.hypot(x - WELL.x, y - WELL.y) < WELL.core + 8) danger = true;
      if (i % 2 === 0) {
        ctx.globalAlpha = 0.6 * (1 - i / 48);
        ctx.fillStyle = danger ? PALETTE.warn : '#9fd8ff';
        ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
      }
      if (danger && i > 4) break;
    }
    ctx.globalAlpha = 1;
  }

  function drawFx(state) {
    for (const r of state.rings) {
      ctx.globalAlpha = Math.max(0, 1 - r.r / r.max) * 0.8;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3;
      circle(r.x, r.y, r.r);
      ctx.stroke();
    }
    for (const p of state.particles) {
      if (p.life <= 0) continue;
      ctx.globalAlpha = Math.min(1, p.life / p.max) * 0.9;
      ctx.fillStyle = p.color;
      const s = p.size * (0.5 + 0.5 * (p.life / p.max));
      ctx.fillRect(p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  }

  function drawScan(state, t) {
    const scan = state.scan;
    if (!scan.active) return;
    const ship = state.ship;
    const p = Math.min(1, scan.t / scan.duration);
    if (scan.kind === 'ping') {
      ctx.globalAlpha = 1 - p;
      ctx.strokeStyle = '#9fd8ff';
      ctx.lineWidth = 3;
      circle(scan.x, scan.y, scan.radius);
      ctx.stroke();
      ctx.lineWidth = 1;
      circle(scan.x, scan.y, scan.radius * 0.85);
      ctx.stroke();
      ctx.globalAlpha = 1;
      return;
    }
    const body = scan.target;
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -t * 60;
    ctx.strokeStyle = 'rgba(242,201,76,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ship.x, ship.y);
    ctx.lineTo(body.x, body.y);
    ctx.stroke();
    ctx.setLineDash([]);
    // contracting lock ring and a sweeping arm on the target
    ctx.strokeStyle = `rgba(255,224,138,${0.4 + 0.6 * p})`;
    ctx.lineWidth = 2.5;
    circle(body.x, body.y, body.r + 8 + (1 - p) * 110);
    ctx.stroke();
    const sweep = t * 6;
    ctx.fillStyle = 'rgba(255,224,138,0.18)';
    ctx.beginPath();
    ctx.moveTo(body.x, body.y);
    ctx.arc(body.x, body.y, body.r + 30, sweep, sweep + 0.7);
    ctx.closePath();
    ctx.fill();
    // progress arc around the ship
    ctx.strokeStyle = '#ffe08a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(ship.x, ship.y, 28, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function drawShip(state, t) {
    const ship = state.ship;
    if (state.outcome && state.outcome !== OUTCOME_WIN) return;
    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.rotate(ship.angle);
    if (ship.thrusting) {
      const len = 20 + Math.sin(t * 50) * 5 + Math.hypot(ship.thrustX, ship.thrustY) * 10;
      const gr = ctx.createLinearGradient(-10, 0, -10 - len, 0);
      gr.addColorStop(0, 'rgba(255,245,200,0.95)');
      gr.addColorStop(0.4, 'rgba(255,170,70,0.8)');
      gr.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.moveTo(-9, -6);
      ctx.lineTo(-10 - len, 0);
      ctx.lineTo(-9, 6);
      ctx.closePath();
      ctx.fill();
    }
    // cargo pods fill as the hold does
    const pods = Math.ceil((ship.cargo / SHIP.hold) * 4);
    for (let i = 0; i < 4; i += 1) {
      ctx.fillStyle = i < pods ? PALETTE.cargo : '#3a4258';
      const side = i % 2 === 0 ? -1 : 1;
      const back = i < 2 ? 0 : -7;
      ctx.fillRect(-6 + back, side * 9 - 3, 6, 6);
    }
    ctx.fillStyle = PALETTE.ship;
    ctx.strokeStyle = '#1b2235';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(19, 0);
    ctx.lineTo(-11, 11);
    ctx.lineTo(-6, 0);
    ctx.lineTo(-11, -11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = PALETTE.shipTrim;
    ctx.fillRect(-4, -1.5, 14, 3);
    circle(7, 0, 3.2);
    ctx.fillStyle = '#bff3ff';
    ctx.fill();
    ctx.restore();
    if (ship.inStorm && Math.floor(t * 10) % 2 === 0) {
      ctx.strokeStyle = 'rgba(184,172,255,0.8)';
      ctx.lineWidth = 1.5;
      circle(ship.x, ship.y, 22);
      ctx.stroke();
    }
  }

  // ---- screen-space HUD ----
  function drawIndicators(state) {
    const ship = state.ship;
    const items = [];
    items.push({ x: STATION.x, y: STATION.y, name: 'Kanjul', color: PALETTE.station, strong: ship.cargo > 0 });
    for (const b of state.planets) items.push({ x: b.x, y: b.y, name: b.name, color: b.depleted ? PALETTE.dim : b.surveyed ? PALETTE.find : '#d7e2f2', strong: false });
    if (state.derelict.revealed && !state.derelict.depleted) items.push({ x: state.derelict.x, y: state.derelict.y, name: 'Pale Lantern', color: '#efe6cc', strong: false });
    const left = 34;
    const right = FIELD.width - 34;
    const top = 34;
    const bottom = FIELD.height - 34;
    for (const it of items) {
      const sx = it.x - cam.x + FIELD.width / 2;
      const sy = it.y - cam.y + FIELD.height / 2;
      if (sx > 0 && sx < FIELD.width && sy > 0 && sy < FIELD.height) continue;
      const dx = sx - FIELD.width / 2;
      const dy = sy - FIELD.height / 2;
      const k = Math.min((right - FIELD.width / 2) / Math.abs(dx || 1e-6), (bottom - FIELD.height / 2) / Math.abs(dy || 1e-6));
      const ex = Math.max(left, Math.min(right, FIELD.width / 2 + dx * k));
      const ey = Math.max(top, Math.min(bottom, FIELD.height / 2 + dy * k));
      const logBottom = LOG.y + 30 + LOG.lines * LOG.line + 14;
      if ((ex < 368 && ey < 188) || (ex > MINI.x - 24 && ey < logBottom) || (Math.abs(ex - FIELD.width / 2) < 104 && ey < 90)) continue;
      const a = Math.atan2(dy, dx);
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(a);
      ctx.fillStyle = it.color;
      ctx.globalAlpha = it.strong ? 1 : 0.8;
      ctx.beginPath();
      const s = it.strong ? 12 : 8;
      ctx.moveTo(s, 0);
      ctx.lineTo(-s * 0.7, s * 0.75);
      ctx.lineTo(-s * 0.7, -s * 0.75);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      const dist = Math.hypot(it.x - ship.x, it.y - ship.y);
      const lx = ex - Math.cos(a) * 22;
      const ly = ey - Math.sin(a) * 18 + 4;
      const align = Math.cos(a) > 0.3 ? 'right' : Math.cos(a) < -0.3 ? 'left' : 'center';
      ctx.globalAlpha = it.strong ? 1 : 0.85;
      text(`${it.name} ${formatDistance(dist)}`, lx, ly, 12, it.color, align, it.strong ? 700 : 500);
      ctx.globalAlpha = 1;
    }
  }

  function bar(x, y, w, h, frac, color, back) {
    roundRect(x, y, w, h, h / 2);
    ctx.fillStyle = back || 'rgba(255,255,255,0.08)';
    ctx.fill();
    if (frac > 0) {
      roundRect(x, y, Math.max(h, w * Math.min(1, frac)), h, h / 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  function drawGauges(state, t, est) {
    const ship = state.ship;
    panel(16, 16, 340, 160);
    ctx.textBaseline = 'middle';
    const low = ship.fuel < SHIP.lowFuel;
    const blink = low && Math.floor(t * 4) % 2 === 0;
    text('FUEL', 30, 38, 12, PALETTE.muted, 'left', 700);
    bar(110, 31, 156, 14, ship.fuel / SHIP.fuel, blink ? PALETTE.warn : low ? '#ff9b6b' : PALETTE.fuel);
    text(`${Math.floor(ship.fuel)}`, 340, 38, 16, low ? PALETTE.warn : PALETTE.text, 'right', 700);
    if (!ship.docked) {
      const short = est.fuel > ship.fuel;
      text(`Return home ≈ ${est.fuel} fuel · ${formatClock(est.seconds)}${short ? '  ⚠ not enough' : ''}`, 110, 58, 12, short ? PALETTE.warn : PALETTE.muted, 'left', short ? 700 : 500);
    } else text('Docked at Kanjul', 110, 58, 12, PALETTE.deliver, 'left', 600);
    text('HOLD', 30, 86, 12, PALETTE.muted, 'left', 700);
    bar(110, 79, 156, 14, ship.cargo / SHIP.hold, ship.cargo >= SHIP.hold ? '#ffd76a' : PALETTE.cargo);
    text(`${ship.cargo}/${SHIP.hold}`, 340, 86, 16, ship.cargo >= SHIP.hold ? '#ffd76a' : PALETTE.text, 'right', 700);
    text('DELIVERED', 30, 116, 12, PALETTE.muted, 'left', 700);
    bar(110, 109, 156, 14, state.delivered / MISSION.goal, PALETTE.deliver);
    text(`${Math.min(state.delivered, MISSION.goal)}/${MISSION.goal}`, 340, 116, 16, PALETTE.text, 'right', 700);
    const speed = Math.hypot(ship.vx, ship.vy);
    text('SPEED', 30, 150, 12, PALETTE.muted, 'left', 700);
    text(`${Math.round(speed)}`, 110, 150, 16, speed > SCAN.maxSpeed ? '#ffb45a' : PALETTE.text, 'left', 700);
    text(speed > SCAN.maxSpeed ? `scan below ${SCAN.maxSpeed}` : 'scan-ready', 150, 150, 12, speed > SCAN.maxSpeed ? '#ffb45a' : PALETTE.deliver, 'left', 600);
    text(`ping ${state.pingCooldown > 0 ? state.pingCooldown.toFixed(1) + 's' : 'ready'}`, 340, 150, 12, state.pingCooldown > 0 ? PALETTE.dim : '#9fd8ff', 'right', 600);
    // the clock
    const c = state.clock;
    const urgent = c <= 30;
    const late = c <= 60;
    panel(FIELD.width / 2 - 86, 16, 172, 62, late ? 'rgba(255,107,91,0.6)' : undefined);
    text('MISSION CLOCK', FIELD.width / 2, 32, 11, late ? PALETTE.warn : PALETTE.muted, 'center', 700);
    const pulse = urgent ? 1 + 0.08 * Math.sin(t * 10) : 1;
    ctx.save();
    ctx.translate(FIELD.width / 2, 57);
    ctx.scale(pulse, pulse);
    text(formatClock(c), 0, 0, 28, late ? PALETTE.warn : PALETTE.text, 'center', 800);
    ctx.restore();
    ctx.textBaseline = 'alphabetic';
  }

  function drawMinimap(state, t) {
    const ship = state.ship;
    const { x, y, w, h, scale } = MINI;
    panel(x - 6, y - 6, w + 12, h + 12);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = 'rgba(4,8,20,0.6)';
    ctx.fillRect(x, y, w, h);
    const mx = (wx) => x + wx * scale;
    const my = (wy) => y + wy * scale;
    ctx.fillStyle = 'rgba(255,90,60,0.25)';
    circle(mx(WELL.x), my(WELL.y), NO_RETURN * scale * 2);
    ctx.fill();
    ctx.fillStyle = '#ff6a40';
    circle(mx(WELL.x), my(WELL.y), 3);
    ctx.fill();
    const storm = state.storm;
    if (storm.active) {
      ctx.fillStyle = 'rgba(142,123,255,0.3)';
      circle(mx(storm.x), my(storm.y), storm.radius * scale);
      ctx.fill();
      ctx.strokeStyle = 'rgba(184,172,255,0.8)';
      ctx.lineWidth = 1;
      ctx.stroke();
    } else if (storm.warned) {
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = `rgba(184,172,255,${0.4 + 0.4 * Math.sin(t * 6)})`;
      circle(mx(storm.planned.x), my(storm.planned.y), storm.radius * scale);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = PALETTE.station;
    ctx.fillRect(mx(STATION.x) - 4, my(STATION.y) - 4, 8, 8);
    for (const b of state.planets) {
      circle(mx(b.x), my(b.y), Math.max(3, b.r * scale * 1.6));
      ctx.fillStyle = b.depleted ? '#3a4258' : b.surveyed ? b.color : '#6a7390';
      ctx.fill();
      if (!b.surveyed) {
        ctx.font = font(9, 700);
        ctx.fillStyle = b.hint ? '#ffe08a' : '#e6ebf5';
        ctx.textAlign = 'center';
        ctx.fillText(b.hint ? '◇' : '?', mx(b.x), my(b.y) - 6);
      }
    }
    const d = state.derelict;
    if (d.revealed) {
      ctx.strokeStyle = d.depleted ? '#555' : '#efe6cc';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(mx(d.x) - 3, my(d.y) - 3);
      ctx.lineTo(mx(d.x) + 3, my(d.y) + 3);
      ctx.moveTo(mx(d.x) + 3, my(d.y) - 3);
      ctx.lineTo(mx(d.x) - 3, my(d.y) + 3);
      ctx.stroke();
    }
    if (state.scan.active && state.scan.kind === 'ping') {
      ctx.strokeStyle = 'rgba(159,216,255,0.8)';
      circle(mx(state.scan.x), my(state.scan.y), state.scan.radius * scale);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(mx(cam.x - FIELD.width / 2), my(cam.y - FIELD.height / 2), FIELD.width * scale, FIELD.height * scale);
    ctx.save();
    ctx.translate(mx(ship.x), my(ship.y));
    ctx.rotate(ship.angle);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-4, 4);
    ctx.lineTo(-4, -4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.restore();
    text('SECTOR MAP', x + 4, y + h - 5, 10, 'rgba(160,175,210,0.7)', 'left', 700);
  }

  function drawLog(state) {
    const lines = [];
    const width = LOG.w - 30;
    for (let i = state.log.length - 1; i >= 0 && lines.length < LOG.lines; i -= 1) {
      const entry = state.log[i];
      if (!entry.lines) entry.lines = wrap(entry.text, 12.5, width - 34);
      if (lines.length > 0 && lines.length + entry.lines.length > LOG.lines) break;
      for (let k = entry.lines.length - 1; k >= 0 && lines.length < LOG.lines; k -= 1) {
        lines.unshift({ text: entry.lines[k], kind: entry.kind, time: k === 0 ? formatClock(entry.time) : '', age: state.time - entry.time, first: k === 0 });
      }
    }
    const h = 30 + LOG.lines * LOG.line + 8;
    panel(LOG.x - 6, LOG.y, LOG.w + 12, h);
    text('DISCOVERY LOG', LOG.x + 6, LOG.y + 20, 11, PALETTE.muted, 'left', 700);
    let y = LOG.y + 40;
    for (const line of lines) {
      const fresh = line.age < 2.5;
      ctx.globalAlpha = fresh ? 1 : 0.82;
      if (line.first) {
        ctx.fillStyle = KIND_COLOR[line.kind] || PALETTE.info;
        circle(LOG.x + 9, y - 4, 3.2);
        ctx.fill();
        text(line.time, LOG.x + 18, y, 10.5, PALETTE.dim, 'left', 600);
      }
      text(line.text, LOG.x + 50, y, 12.5, line.kind === LOG_INFO ? (fresh ? PALETTE.text : '#c4cde0') : KIND_COLOR[line.kind], 'left', fresh ? 600 : 500);
      y += LOG.line;
    }
    ctx.globalAlpha = 1;
  }

  function drawPrompt(state, t) {
    const msg = state.message;
    if (msg.timer > 0 && msg.text) {
      ctx.globalAlpha = Math.min(1, msg.timer * 2);
      const w = measure(msg.text, 16, 600) + 36;
      roundRect(FIELD.width / 2 - w / 2, FIELD.height - 104, w, 34, 17);
      ctx.fillStyle = 'rgba(20,12,16,0.85)';
      ctx.fill();
      ctx.strokeStyle = KIND_COLOR[msg.kind] || PALETTE.info;
      ctx.stroke();
      text(msg.text, FIELD.width / 2, FIELD.height - 81, 16, KIND_COLOR[msg.kind] || PALETTE.text, 'center', 600);
      ctx.globalAlpha = 1;
    }
    const p = state.prompt;
    if (!p.text) return;
    const w = measure(p.text, 17, 700) + 44;
    roundRect(FIELD.width / 2 - w / 2, FIELD.height - 58, w, 38, 19);
    ctx.fillStyle = 'rgba(10,14,28,0.85)';
    ctx.fill();
    const color = KIND_COLOR[p.kind] || PALETTE.text;
    ctx.strokeStyle = color;
    ctx.globalAlpha = p.kind === LOG_FIND ? 0.6 + 0.4 * Math.sin(t * 5) : 0.6;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
    text(p.text, FIELD.width / 2, FIELD.height - 33, 17, color, 'center', 700);
  }

  function drawToast(state) {
    const toast = state.toasts[0];
    if (!toast) return;
    const a = toast.age;
    const inT = Math.min(1, a / 0.28);
    const ease = 1 - (1 - inT) ** 3;
    const fade = a > 2.9 ? Math.max(0, 1 - (a - 2.9) / 0.5) : 1;
    const color = KIND_COLOR[toast.kind] || PALETTE.find;
    const w = Math.max(measure(toast.title, 30, 800), measure(toast.detail, 17, 500), 260) + 70;
    const h = 108;
    const x = FIELD.width / 2;
    const y = 112;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(x, y + h / 2);
    const s = 0.75 + 0.25 * ease + (a < 0.4 ? Math.sin((a / 0.4) * Math.PI) * 0.05 : 0);
    ctx.scale(s, s);
    roundRect(-w / 2, -h / 2, w, h, 14);
    ctx.fillStyle = 'rgba(10,14,28,0.9)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
    // a light sweep across the card as it lands
    if (a < 0.8) {
      const sx = -w / 2 + (a / 0.8) * w;
      const gr = ctx.createLinearGradient(sx - 60, 0, sx + 60, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.5, 'rgba(255,255,255,0.18)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gr;
      roundRect(-w / 2, -h / 2, w, h, 14);
      ctx.fill();
    }
    ctx.fillStyle = color;
    ctx.fillRect(-w / 2 + 24, -h / 2 + 30, 26, 2);
    ctx.fillRect(w / 2 - 50, -h / 2 + 30, 26, 2);
    text(toast.kicker, 0, -h / 2 + 36, 13, color, 'center', 800);
    text(toast.title, 0, 6, 30, PALETTE.text, 'center', 800);
    text(toast.detail, 0, 36, 17, color, 'center', 600);
    ctx.restore();
    if (state.toasts.length > 1) text(`+${state.toasts.length - 1} more`, x + w / 2 - 10, y + h + 16, 12, PALETTE.muted, 'right', 600);
  }

  function drawVignette(state, t) {
    const ship = state.ship;
    let color = null;
    let strength = 0;
    if (ship.inStorm) {
      color = '120,100,255';
      strength = 0.35 + 0.1 * Math.sin(t * 7);
    } else if (ship.fuel < SHIP.lowFuel && !ship.docked && !state.outcome) {
      color = '255,70,50';
      strength = 0.18 + 0.12 * Math.sin(t * 5);
    } else if (state.clock <= 20 && !state.outcome) {
      color = '255,70,50';
      strength = 0.15;
    }
    if (!color) return;
    const gr = ctx.createRadialGradient(FIELD.width / 2, FIELD.height / 2, FIELD.height * 0.45, FIELD.width / 2, FIELD.height / 2, FIELD.width * 0.7);
    gr.addColorStop(0, `rgba(${color},0)`);
    gr.addColorStop(1, `rgba(${color},${strength})`);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);
  }

  // ---- panels ----
  function shade(alpha) {
    ctx.fillStyle = `rgba(3,5,12,${alpha})`;
    ctx.fillRect(0, 0, FIELD.width, FIELD.height);
  }

  function drawTitle(best, t) {
    shade(0.45);
    const w = 760;
    const h = 470;
    const x = (FIELD.width - w) / 2;
    const y = (FIELD.height - h) / 2;
    panel(x, y, w, h);
    ctx.textBaseline = 'alphabetic';
    text('A SALVAGE RUN AT THE EDGE OF CHARTED SPACE', FIELD.width / 2, y + 44, 13, PALETTE.shipTrim, 'center', 700);
    text('STARLIGHT SALVAGE', FIELD.width / 2, y + 104, 56, PALETTE.text, 'center', 800);
    const lines = [
      ['Survey six worlds, recover what the old colonies left behind and deliver', PALETTE.text],
      [`${MISSION.goal} units to Kanjul Station before the ${formatClock(MISSION.seconds)} mission clock runs out.`, PALETTE.text],
      ['', PALETTE.text],
      ['Fuel buys speed, and you must slow down to scan or dock. The far worlds pay', PALETTE.muted],
      ['the most; ice and depots refill your tanks. A beacon hides a richer, deadlier prize.', PALETTE.muted],
    ];
    let ly = y + 152;
    for (const [line, color] of lines) {
      text(line, FIELD.width / 2, ly, 18, color, 'center', 500);
      ly += 26;
    }
    const keys = [['WASD / Arrows', 'thrust'], ['Shift / Space', 'brake'], ['E / Click', 'scan · ping'], ['P', 'pause'], ['M', 'sound']];
    const items = keys.map(([key, what]) => ({ key, what, kw: measure(key, 14, 700) + 18, ww: measure(what, 14, 500) }));
    const gap = 20;
    const totalW = items.reduce((sum, it) => sum + it.kw + 8 + it.ww, 0) + gap * (items.length - 1);
    let kx = FIELD.width / 2 - totalW / 2;
    const ky = y + 318;
    for (const { key, what, kw, ww } of items) {
      roundRect(kx, ky - 18, kw, 28, 6);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.stroke();
      text(key, kx + kw / 2, ky + 1, 14, PALETTE.text, 'center', 700);
      text(what, kx + kw + 8, ky + 1, 14, PALETTE.muted, 'left', 500);
      kx += kw + 8 + ww + gap;
    }
    text(best > 0 ? `Best score ${best}` : 'No contract completed yet', FIELD.width / 2, y + 374, 16, PALETTE.muted, 'center', 600);
    ctx.globalAlpha = 0.65 + 0.35 * Math.sin(t * 3);
    text('Press Space or click to launch', FIELD.width / 2, y + 428, 24, PALETTE.cargo, 'center', 700);
    ctx.globalAlpha = 1;
  }

  function drawPaused() {
    shade(0.55);
    const w = 520;
    const h = 220;
    const x = (FIELD.width - w) / 2;
    const y = (FIELD.height - h) / 2;
    panel(x, y, w, h);
    text('PAUSED', FIELD.width / 2, y + 70, 44, PALETTE.text, 'center', 800);
    text('The clock is stopped. Your drift is not going anywhere.', FIELD.width / 2, y + 116, 17, PALETTE.muted, 'center', 500);
    text('Press P, Esc or Space to resume', FIELD.width / 2, y + 176, 22, PALETTE.cargo, 'center', 700);
  }

  const REASONS = {
    [OUTCOME_CLOCK]: ['The mission clock ran out.', 'Tip: the far worlds fill the hold in a single stop.'],
    [OUTCOME_ADRIFT]: ['Tanks dry, drifting. Kanjul sends a tug, and the bill.', 'Tip: watch "Return home" under the fuel gauge, cruise slower and brake earlier.'],
    [OUTCOME_WELL]: ['The Hollow Star took your ship.', 'Tip: inside the dashed red ring its pull beats your engines.'],
  };

  function drawOver(state, best, t) {
    shade(0.55);
    const won = state.outcome === OUTCOME_WIN;
    const w = 760;
    const h = 500;
    const x = (FIELD.width - w) / 2;
    const y = (FIELD.height - h) / 2;
    panel(x, y, w, h, won ? 'rgba(110,231,160,0.6)' : 'rgba(255,107,91,0.6)');
    ctx.textBaseline = 'alphabetic';
    text(won ? 'CONTRACT COMPLETE' : 'MISSION FAILED', FIELD.width / 2, y + 66, 46, won ? PALETTE.deliver : PALETTE.warn, 'center', 800);
    const s = state.stats;
    const sub = won
      ? `${MISSION.goal} units delivered to Kanjul Station with ${formatClock(state.clock)} to spare.`
      : `${REASONS[state.outcome][0]} ${Math.min(state.delivered, MISSION.goal)} of ${MISSION.goal} delivered.`;
    text(sub, FIELD.width / 2, y + 102, 18, PALETTE.text, 'center', 500);
    const rows = [
      ['Delivered', `${Math.min(state.delivered, MISSION.goal)} / ${MISSION.goal}`],
      ['Time left', formatClock(state.clock)],
      ['Fuel left', `${Math.floor(state.ship.fuel)}`],
      ['Worlds surveyed', `${s.surveyed} / 6`],
      ['Discoveries', `${s.discoveries}`],
      ['Pale Lantern', s.derelict ? 'salvaged' : state.derelict.revealed ? 'found, not boarded' : 'never found'],
    ];
    const colX = [x + 70, x + 400];
    for (let i = 0; i < rows.length; i += 1) {
      const cx = colX[i % 2];
      const cy = y + 150 + Math.floor(i / 2) * 40;
      text(rows[i][0], cx, cy, 16, PALETTE.muted, 'left', 600);
      text(rows[i][1], cx + 290, cy, 18, PALETTE.text, 'right', 700);
    }
    // grade and score
    const sy = y + 300;
    if (won) {
      circle(x + 110, sy + 6, 36);
      ctx.fillStyle = 'rgba(242,201,76,0.12)';
      ctx.fill();
      ctx.strokeStyle = PALETTE.cargo;
      ctx.lineWidth = 2;
      ctx.stroke();
      text(state.grade, x + 110, sy + 22, 44, PALETTE.cargo, 'center', 800);
      const title = { S: 'Legend of the Reach', A: 'Deep Salvager', B: 'Reliable Hauler', C: 'Contract Filled' }[state.grade];
      text(title, x + 170, sy - 2, 22, PALETTE.text, 'left', 700);
      text(`Score ${state.score}${state.score >= best && best > 0 ? '  · new best!' : `  · best ${best}`}`, x + 170, sy + 26, 17, PALETTE.cargo, 'left', 600);
    } else {
      text(REASONS[state.outcome][1], FIELD.width / 2, sy, 17, PALETTE.cargo, 'center', 600);
      text(`Salvage score ${state.score}  · best ${best}`, FIELD.width / 2, sy + 30, 16, PALETTE.muted, 'center', 600);
    }
    // the route flown
    const route = s.route.join('  ›  ');
    const routeLines = wrap(route, 14, w - 100, 600);
    text('ROUTE FLOWN', FIELD.width / 2, y + 370, 11, PALETTE.muted, 'center', 700);
    for (let i = 0; i < Math.min(2, routeLines.length); i += 1) text(routeLines[i], FIELD.width / 2, y + 392 + i * 20, 14, '#c4cde0', 'center', 600);
    ctx.globalAlpha = 0.65 + 0.35 * Math.sin(t * 3);
    text('Press Space or click to fly again', FIELD.width / 2, y + h - 26, 22, PALETTE.cargo, 'center', 700);
    ctx.globalAlpha = 1;
  }

  // ---- the frame ----
  function placeCamera(state, screen, t) {
    if (screen === SCREEN_TITLE) {
      cam.x = 2960 + Math.sin(t * 0.07) * 260;
      cam.y = 1580 + Math.sin(t * 0.05) * 120;
    } else {
      const ship = state.ship;
      cam.x = ship.x + ship.vx * 0.4;
      cam.y = ship.y + ship.vy * 0.4;
    }
    cam.x = Math.max(FIELD.width / 2, Math.min(WORLD.width - FIELD.width / 2, cam.x));
    cam.y = Math.max(FIELD.height / 2, Math.min(WORLD.height - FIELD.height / 2, cam.y));
  }

  /**
   * Paint one frame. `world` gives the state and the return estimate; `t` is the animation clock in
   * seconds (the mission time in play, a free-running one on the title).
   */
  function draw(world, screen, best, t) {
    const state = world.state;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PALETTE.backdrop;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, FIELD.width, FIELD.height);
    ctx.clip();
    placeCamera(state, screen, t);
    drawStars(t);
    ctx.save();
    ctx.translate(Math.round(FIELD.width / 2 - cam.x), Math.round(FIELD.height / 2 - cam.y));
    drawBorder();
    drawWell(t);
    drawStation(state, t);
    const inRange = screen === SCREEN_TITLE ? null : world.bodyInRange();
    for (const body of state.planets) drawPlanet(state, body, t, body === inRange);
    drawDerelict(state, t);
    drawStorm(state, t);
    if (screen !== SCREEN_TITLE) {
      drawTrajectory(state);
      drawFx(state);
      drawScan(state, t);
      drawShip(state, t);
    }
    ctx.restore();
    if (screen === SCREEN_TITLE) {
      drawTitle(best, t);
      ctx.restore();
      return;
    }
    drawVignette(state, t);
    drawIndicators(state);
    world.returnEstimate(estimate);
    drawGauges(state, t, estimate);
    drawMinimap(state, t);
    drawLog(state);
    if (screen === SCREEN_PLAY) {
      drawToast(state);
      drawPrompt(state, t);
    } else if (screen === SCREEN_PAUSED) drawPaused();
    else if (screen === SCREEN_OVER) drawOver(state, best, t);
    ctx.restore();
  }

  resize();
  window.addEventListener('resize', resize);
  return { draw };
}
