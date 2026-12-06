// Keyboard and pointer input. Held keys give a thrust direction and the brake; one-shot presses
// (start, pause, scan, mute) are queued as bit flags and taken once by the loop, so a press between
// two frames is never lost and never counted twice.

export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_SCAN = 4;
export const ACTION_MUTE = 8;
export const ACTION_ANY = 16;

const LEFT = new Set(['ArrowLeft', 'KeyA']);
const RIGHT = new Set(['ArrowRight', 'KeyD']);
const UP = new Set(['ArrowUp', 'KeyW']);
const DOWN = new Set(['ArrowDown', 'KeyS']);
const BRAKE = new Set(['ShiftLeft', 'ShiftRight', 'Space', 'KeyX']);
const CONFIRM = new Set(['Space', 'Enter']);
const PAUSE = new Set(['KeyP', 'Escape']);
const SCAN = new Set(['KeyE', 'KeyF']);
const MUTE = new Set(['KeyM']);

export function createInput(target) {
  const held = new Set();
  let actions = 0;

  window.addEventListener('keydown', (event) => {
    const code = event.code;
    let used = false;
    if (LEFT.has(code) || RIGHT.has(code) || UP.has(code) || DOWN.has(code) || BRAKE.has(code)) {
      held.add(code);
      used = true;
    }
    if (!event.repeat) {
      if (CONFIRM.has(code)) actions |= ACTION_CONFIRM;
      if (PAUSE.has(code)) actions |= ACTION_PAUSE;
      if (SCAN.has(code)) actions |= ACTION_SCAN;
      if (MUTE.has(code)) actions |= ACTION_MUTE;
      actions |= ACTION_ANY;
    }
    if (used || CONFIRM.has(code) || PAUSE.has(code) || SCAN.has(code) || MUTE.has(code)) event.preventDefault();
  });
  window.addEventListener('keyup', (event) => {
    held.delete(event.code);
  });
  // A key released while the tab is hidden never sends keyup: let go of everything on blur.
  window.addEventListener('blur', () => held.clear());
  target.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    actions |= ACTION_CONFIRM | ACTION_SCAN | ACTION_ANY;
  });
  target.addEventListener('contextmenu', (event) => event.preventDefault());

  function any(set) {
    for (const code of set) if (held.has(code)) return true;
    return false;
  }

  return {
    /** The thrust direction as [x, y], each -1, 0 or 1 (screen axes: y grows downward). */
    thrust() {
      return [(any(RIGHT) ? 1 : 0) - (any(LEFT) ? 1 : 0), (any(DOWN) ? 1 : 0) - (any(UP) ? 1 : 0)];
    },
    brake() {
      return any(BRAKE);
    },
    /** The one-shot presses since the last call, as ACTION_* flags. */
    takeActions() {
      const taken = actions;
      actions = 0;
      return taken;
    },
  };
}
