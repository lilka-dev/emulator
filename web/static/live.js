// The board's live protocol buffer in shared wasm memory: the layout the desktop
// app maps from a file (crates/lilka-board/src/live.rs). Used by the page and
// by web/test/boot.mjs.
export const Status = { RUNNING: 1, PAUSED: 2, FINISHED: 3, FAILED: 4 };
const CPU_HZ = 240e6;

export class Live {
  constructor(module) {
    this.layout = JSON.parse(module.UTF8ToString(module._lilka_web_layout()));
    this.base = module._lilka_web_live();
    this.memory = module.HEAPU8.buffer;
    const { size, pixels, width, height, audio, audio_capacity } = this.layout;
    this.u32 = new Uint32Array(this.memory, this.base, size / 4);
    this.u64 = new BigUint64Array(this.memory, this.base, 16);
    this.pixels = new Uint8Array(this.memory, this.base + pixels, width * height * 4);
    this.pcm = new Uint32Array(this.memory, this.base + audio, audio_capacity);
  }

  word(offset) { return Atomics.load(this.u32, offset / 4); }
  wide(offset) { return Number(Atomics.load(this.u64, offset / 8)); }

  get status() { return this.word(this.layout.status); }
  get ended() { return this.status >= Status.FINISHED; }
  get guestSeconds() { return this.wide(this.layout.time) / CPU_HZ; }
  /** Odd while the board is writing the picture. */
  get frame() { return this.word(this.layout.frame); }
  get running() { return this.word(this.layout.run) !== 0; }
  set running(value) { Atomics.store(this.u32, this.layout.run / 4, value ? 1 : 0); }

  /** Button pins are active-low. */
  setPin(pin, high) {
    const index = this.layout.input / 4 + (pin >> 5);
    const bit = 1 << (pin & 31);
    if (high) Atomics.or(this.u32, index, bit);
    else Atomics.and(this.u32, index, ~bit);
  }
  releaseInputs() {
    Atomics.store(this.u64, this.layout.input / 8, (1n << BigInt(this.layout.input_pins)) - 1n);
  }
}
