// QEMU with the Lilka board, compiled to WebAssembly (web/build.py). It runs on
// worker threads; the page reaches it only through this class and Live.
import createQemu from './qemu-system-xtensa.js';
import { Live } from './live.js';

const ROM = 'rom/esp32s3_rev0_rom.bin';
const APP = '/lilka/app.bin';
const OUTPUT = '/tmp/lilka-output';
const UART = '/tmp/lilka-uart.log';
const REQUEST_RESET = 1;
const REQUEST_STOP = 2;
const LOG_LINES = 500;

export class Emulator {
  static async load() {
    const log = [];
    const remember = (line) => {
      log.push(line);
      if (log.length > LOG_LINES) log.shift();
    };
    const rom = fetch(ROM).then((response) => {
      if (!response.ok) throw new Error(`ROM ESP32-S3 не знайдено (${ROM})`);
      return response.arrayBuffer();
    });
    const [module, romBytes] = await Promise.all([
      createQemu({
        print: remember,
        printErr: (line) => {
          remember(line);
          if (!line.includes('unsupported syscall')) console.warn('[lilka]', line);
        },
      }),
      rom,
    ]);
    module.FS.mkdirTree('/lilka/rom');
    module.FS.writeFile('/lilka/' + ROM, new Uint8Array(romBytes));
    return new Emulator(module, log);
  }

  constructor(module, log) {
    this.module = module;
    this.log = log;
    this.live = new Live(module);
    this.uartOffset = 0;
  }

  /** QEMU initializes once per page: a second start needs a reload. */
  start({ firmware, session, sd, app, threads }) {
    const args = ['--firmware', firmware, '--state', session, '--sd', sd,
      '--output', OUTPUT, '--uart', UART, '--threads', threads];
    if (app) {
      this.module.FS.writeFile(APP, app);
      args.push('--app', APP);
    } else {
      args.push('--resume');
    }
    this.module.callMain(args);
  }
  reset() {
    this.live.releaseInputs();
    this.live.running = true;
    this.module._lilka_web_request(REQUEST_RESET);
  }
  /** The board writes the SD card back, then reports FINISHED or FAILED. */
  requestStop() {
    this.live.running = true;
    this.module._lilka_web_request(REQUEST_STOP);
  }
  get sdWritten() {
    return this.module.FS.analyzePath(OUTPUT + '/sd-folder-flushed').exists;
  }
  get errors() {
    return this.log.filter((line) => line.startsWith('Lilka') || line.includes('rror')).slice(-3).join('\n');
  }

  /** UART bytes received since the last call. */
  readUart() {
    const { FS } = this.module;
    if (!FS.analyzePath(UART).exists) return new Uint8Array();
    const size = FS.stat(UART).size;
    const bytes = new Uint8Array(Math.max(size - this.uartOffset, 0));
    if (bytes.length) {
      const stream = FS.open(UART, 'r');
      FS.read(stream, bytes, 0, bytes.length, this.uartOffset);
      FS.close(stream);
      this.uartOffset = size;
    }
    return bytes;
  }

  get stats() {
    const { live } = this;
    return {
      status: live.status,
      guestSeconds: live.guestSeconds,
      pcmFrames: live.wide(live.layout.audio_head),
      playedFrames: live.wide(live.layout.played),
      underruns: live.wide(live.layout.underruns),
      playbackDropped: live.wide(live.layout.playback_dropped),
    };
  }
}
