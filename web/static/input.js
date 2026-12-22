// Pin numbers from src/controls.rs.
const BUTTONS = {
  up: [38, 'arrowup'], down: [41, 'arrowdown'], left: [39, 'arrowleft'], right: [40, 'arrowright'],
  a: [5, 'z'], b: [6, 'x'], c: [10, 'c'], d: [9, 'v'], select: [0, 'tab'], start: [4, 'enter'],
};
const KEYS = Object.fromEntries(Object.entries(BUTTONS).map(([name, [, key]]) => [key, name]));
// The interpreted CPU polls buttons less often than real hardware: hold every
// press long enough that a quick tap is not missed.
const MIN_HOLD_MS = 120;

/** Keyboard and on-screen buttons. `hotkeys` maps other keys to actions. */
export class Input {
  constructor(live, hotkeys) {
    this.live = live;
    this.hotkeys = hotkeys;
    this.enabled = false;
    this.pressedAt = {};
    this.elements = Object.fromEntries(
      [...document.querySelectorAll('[data-button]')].map((element) => [element.dataset.button, element]));
    addEventListener('keydown', (event) => this.keyDown(event));
    addEventListener('keyup', (event) => this.press(KEYS[event.key.toLowerCase()], false));
    addEventListener('blur', () => Object.keys(this.pressedAt).forEach((name) => this.press(name, false)));
    for (const [name, element] of Object.entries(this.elements)) {
      element.addEventListener('pointerdown', (event) => {
        element.setPointerCapture(event.pointerId);
        this.press(name, true);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        element.addEventListener(type, () => this.press(name, false));
      }
    }
  }

  keyDown(event) {
    if (!this.enabled || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.matches?.('input, select')) return;
    const key = event.key.toLowerCase();
    if (!KEYS[key] && !this.hotkeys[key]) return;
    event.preventDefault();
    if (event.repeat) return;
    if (KEYS[key]) this.press(KEYS[key], true);
    else this.hotkeys[key]();
  }
  press(name, down) {
    if (!this.enabled || !BUTTONS[name]) return;
    if (down) {
      this.pressedAt[name] = performance.now();
    } else {
      const held = performance.now() - (this.pressedAt[name] ?? 0);
      if (held < MIN_HOLD_MS) {
        setTimeout(() => this.press(name, false), MIN_HOLD_MS - held);
        return;
      }
    }
    this.live.setPin(BUTTONS[name][0], !down);
    this.elements[name]?.classList.toggle('held', down);
  }
}
