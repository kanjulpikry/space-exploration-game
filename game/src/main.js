// Boot and the one loop: input is read every frame, the world advances in fixed 1/60 s steps
// (several in a slow frame, none in a fast one), and the renderer paints what is there. The game
// moves between four screens: title, play, paused and the end of the mission.
//
// ?seed=N fixes the mission's rolls (site yields, the storm's path). ?shot=start|play|end (or 1|2|3,
// with &seed=N) stages that scene instead of running the loop, paints it twice and sets
// window.__shotReady for a screenshot.
import { BEST_KEY, MISSION, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE, STEP } from './config.js';
import { createRandom } from './random.js';
import {
  createWorld, EVENT_DELIVER, EVENT_DENIED, EVENT_DISCOVERY, EVENT_DOCK, EVENT_FUEL, EVENT_LOSE, EVENT_PING,
  EVENT_SCAN, EVENT_SIGNAL, EVENT_STORM, EVENT_WARN, EVENT_WIN, OUTCOME_WIN,
} from './world.js';
import { ACTION_ANY, ACTION_CONFIRM, ACTION_MUTE, ACTION_PAUSE, ACTION_SCAN, createInput } from './input.js';
import { createRenderer } from './render.js';
import { createAudio } from './audio.js';
import { stageShot } from './shots.js';

/** The longest frame the loop catches up on; a longer stall (a hidden tab) is dropped, not replayed. */
const MAX_FRAME = 0.25;
/** How long the end screen ignores presses, so a scan click at the last moment does not restart. */
const END_GRACE = 0.9;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const world = createWorld(createRandom(seed));
const renderer = createRenderer(canvas);

function readBest() {
  try {
    return Number.parseInt(window.localStorage.getItem(BEST_KEY) ?? '0', 10) || 0;
  } catch {
    return 0;
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Storage can be off (private windows): the best score then lasts this visit only.
  }
}

function runShot(name) {
  const scene = stageShot(name, world);
  let painted = 0;
  function paint() {
    renderer.draw(world, scene.screen, scene.best, scene.time);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput(canvas);
  const audio = createAudio();
  let screen = SCREEN_TITLE;
  let best = readBest();
  let accumulator = 0;
  let last = performance.now();
  let titleTime = 0;
  let endTime = 0;
  let pendingScan = false;

  // Screen readers (and anyone watching the page's text) hear the screen changes and each finding.
  function announce(message) {
    status.textContent = message;
  }

  function startGame() {
    world.reset();
    accumulator = 0;
    pendingScan = false;
    screen = SCREEN_PLAY;
    announce(`Launched. Deliver ${MISSION.goal} units to Kanjul Station. Fuel 100.`);
  }

  function endGame() {
    screen = SCREEN_OVER;
    endTime = 0;
    const state = world.state;
    if (state.outcome === OUTCOME_WIN && state.score > best) {
      best = state.score;
      saveBest(best);
    }
    announce(state.outcome === OUTCOME_WIN
      ? `Contract complete. Grade ${state.grade}. Score ${state.score}.`
      : `Mission failed. ${state.log[state.log.length - 1].text}`);
  }

  function handleActions() {
    const actions = input.takeActions();
    if (actions & ACTION_ANY) audio.unlock();
    if (actions & ACTION_MUTE) announce(audio.toggleMute() ? 'Sound off.' : 'Sound on.');
    if (screen === SCREEN_TITLE) {
      if (actions & ACTION_CONFIRM) startGame();
    } else if (screen === SCREEN_OVER) {
      if (actions & ACTION_CONFIRM && endTime > END_GRACE) startGame();
    } else if (screen === SCREEN_PLAY) {
      if (actions & ACTION_PAUSE) {
        screen = SCREEN_PAUSED;
        audio.setThrust(false, false);
        announce('Paused.');
      } else if (actions & ACTION_SCAN) pendingScan = true;
    } else if (screen === SCREEN_PAUSED && actions & (ACTION_PAUSE | ACTION_CONFIRM)) {
      screen = SCREEN_PLAY;
      announce('Playing.');
    }
  }

  function react(events) {
    const state = world.state;
    if (events & EVENT_WIN) audio.win();
    else if (events & EVENT_LOSE) audio.lose();
    else if (events & EVENT_DELIVER) audio.deliver();
    else if (events & EVENT_SIGNAL) audio.signal();
    else if (events & EVENT_DISCOVERY) audio.discover();
    else if (events & EVENT_FUEL) audio.fuel();
    if (events & EVENT_SCAN) audio.scan();
    if (events & EVENT_PING) audio.ping();
    if (events & EVENT_DOCK) audio.dock();
    if (events & EVENT_DENIED) audio.deny();
    if (events & (EVENT_WARN | EVENT_STORM)) audio.warn();
    if (events & (EVENT_DISCOVERY | EVENT_DELIVER | EVENT_WARN | EVENT_STORM | EVENT_SIGNAL | EVENT_DOCK) && state.log.length > 0) {
      announce(state.log[state.log.length - 1].text);
    } else if (events & EVENT_DENIED && state.message.timer > 0) announce(state.message.text);
  }

  function step() {
    const [ix, iy] = input.thrust();
    const events = world.step(STEP, ix, iy, input.brake(), pendingScan);
    pendingScan = false;
    if (events) react(events);
    const ship = world.state.ship;
    audio.setThrust(ship.thrusting, ship.braking);
    if (world.state.outcome) {
      audio.setThrust(false, false);
      endGame();
    }
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const elapsed = Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    handleActions();
    if (screen === SCREEN_PLAY) {
      accumulator += elapsed;
      while (accumulator >= STEP && screen === SCREEN_PLAY) {
        step();
        accumulator -= STEP;
      }
    } else {
      accumulator = 0;
      if (screen === SCREEN_TITLE) titleTime += elapsed;
      if (screen === SCREEN_OVER) {
        endTime += elapsed;
        // the bursts and rings keep settling behind the panel
        world.step(elapsed, 0, 0, false, false);
      }
    }
    renderer.draw(world, screen, best, screen === SCREEN_TITLE ? titleTime : world.state.time + endTime);
  }

  // Leaving the tab pauses a running mission rather than letting the clock run unseen.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      audio.setThrust(false, false);
      announce('Paused.');
    }
  });

  announce('Starlight Salvage. Press Space or click to launch.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();
