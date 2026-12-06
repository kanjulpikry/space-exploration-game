// Every tuning number, name and colour in one place. The screen is a fixed 1280x720 logical view
// (the renderer scales it to the window); the world it looks into is larger and scrolls with the ship.

export const FIELD = { width: 1280, height: 720 };

/** The sector. Past `edge` from a border a soft current pushes the ship back in. */
export const WORLD = { width: 5040, height: 3360, edge: 160, edgePush: 240 };

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

export const MISSION = {
  seconds: 240,
  goal: 120,
  /** When the long-range forecast warns of the ion storm, and when it forms. */
  stormWarn: 45,
  stormAt: 60,
};

export const SHIP = {
  accel: 200, // px/s^2 at full thrust
  burn: 10, // fuel per second at full thrust (so 1 fuel buys 20 px/s of speed change)
  brakeAccel: 220,
  maxSpeed: 520,
  drag: 0.025, // fraction of speed lost per second: space is nearly frictionless
  fuel: 100,
  hold: 60,
  radius: 14,
  turnRate: 9, // rad/s the hull swings toward the thrust direction
  adriftSpeed: 30,
  adriftSeconds: 3,
  lowFuel: 25,
};

export const SCAN = {
  range: 150, // beyond a planet's surface
  maxSpeed: 140,
  seconds: 1.5,
  slack: 50, // how far past range a running lock survives
  pingRange: 2000,
  pingSeconds: 1.2,
  pingCooldown: 3,
};

/** Cruise speed the return estimate assumes. */
export const RETURN_CRUISE = 250;

export const STATION = {
  name: 'Kanjul Station',
  short: 'Kanjul',
  x: 840,
  y: 1680,
  radius: 58,
  dockRange: 150,
  dockSpeed: 170,
  unloadSeconds: 1.8,
  refuelPerSecond: 25,
};

/** A collapsed dim star whose pull bends every route that passes it. Touch the core and the run is over. */
export const WELL = {
  name: 'the Hollow Star',
  x: 3570,
  y: 1680,
  core: 56,
  strength: 5.2e6, // pull = strength / r^2 (px/s^2); equals full thrust at about r = 161
  influence: 1150,
};

/** The risky prize: a wreck in a tight orbit of the Hollow Star, hidden until a beacon, a ping or your eyes find it. */
export const DERELICT = {
  id: 'lantern',
  name: 'Pale Lantern',
  x: 3675,
  y: 1498,
  r: 18,
  range: 130,
  revealRange: 430,
  color: '#d8d2c0',
  sites: [
    { kind: 'salvage', name: 'Pale Lantern cargo bay', amount: 50, vary: 0 },
    { kind: 'fuel', name: 'Sealed reactor cells', amount: 25, vary: 0 },
  ],
};

export const STORM = {
  radius: 380,
  speed: 12,
  fuelFactor: 2,
  buffet: 90,
};

/**
 * The six planets, nearest first. Further out pays better: the far worlds hold the big hauls,
 * the near ones hold small salvage and the fuel that makes the long trips possible.
 * `vary` adds 0 or that much to an amount, rolled per mission.
 */
export const PLANETS = [
  {
    id: 'brindle', name: 'Brindle', x: 1624, y: 1120, r: 44, color: '#8fbf7a', shade: '#2f4a2a',
    sites: [
      { kind: 'salvage', name: 'Lichen-crusted hull plates', amount: 15, vary: 0 },
      { kind: 'fuel', name: 'Polar ice shelf', amount: 20, vary: 5 },
    ],
  },
  {
    id: 'ilvar', name: 'Ilvar', x: 1736, y: 2324, r: 54, color: '#d09a62', shade: '#4d3020',
    sites: [{ kind: 'salvage', name: 'Crashed survey drone', amount: 20, vary: 5 }],
  },
  {
    id: 'teth', name: 'Teth Prime', x: 2590, y: 1568, r: 72, color: '#6f93dc', shade: '#1e2c55', ring: true,
    sites: [
      { kind: 'salvage', name: 'Silent relay mast', amount: 20, vary: 0 },
      { kind: 'beacon', name: 'Looping distress beacon', amount: 0, vary: 0 },
    ],
  },
  {
    id: 'corrow', name: 'Corrow', x: 3220, y: 630, r: 50, color: '#b9bccd', shade: '#3a3c4c',
    sites: [
      { kind: 'fuel', name: 'Abandoned fuel depot', amount: 45, vary: 0 },
      { kind: 'salvage', name: 'Miners\' tool lockers', amount: 10, vary: 5 },
    ],
  },
  {
    id: 'ashkel', name: 'Ashkel', x: 3906, y: 2646, r: 64, color: '#d6654e', shade: '#4f1a14',
    sites: [{ kind: 'salvage', name: 'Ore-veined canyon', amount: 40, vary: 5 }],
  },
  {
    id: 'vey', name: 'Vey\'s Reach', x: 4564, y: 1120, r: 58, color: '#a283dd', shade: '#2e2050', ring: true,
    sites: [
      { kind: 'salvage', name: 'Collapsed colony dome', amount: 55, vary: 5 },
      { kind: 'fuel', name: 'Colony reserve tanks', amount: 15, vary: 0 },
    ],
  },
];

export const PALETTE = {
  backdrop: '#05060c',
  space: '#070a16',
  text: '#eef1f7',
  muted: '#8d96ab',
  dim: '#4a5268',
  panel: 'rgba(12, 16, 30, 0.82)',
  panelEdge: 'rgba(120, 150, 210, 0.28)',
  ship: '#e8eef8',
  shipTrim: '#4fc3f7',
  flame: '#ffb347',
  fuel: '#4fd1e8',
  cargo: '#f2c94c',
  deliver: '#6ee7a0',
  warn: '#ff6b5b',
  find: '#f2c94c',
  info: '#9fb3d9',
  storm: '#8e7bff',
  well: '#ff5a3c',
  station: '#7fe0c4',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where the best score is kept between visits (this browser only). */
export const BEST_KEY = 'starlight-salvage.best';

export const SCREEN_TITLE = 'title';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';
