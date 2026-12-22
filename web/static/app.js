// The page: connects the controls to the emulator, its storage, screen and input.
import { startAudio } from './audio.js';
import { Emulator } from './emulator.js';
import { Input } from './input.js';
import { downloadLatest } from './keira.js';
import { Status } from './live.js';
import { Screen } from './screen.js';
import { Storage } from './storage.js';
import { zip } from './zip.js';

// Saving a large SD card can take a while; after this the user may give up on it.
const SAVE_WARNING_MS = 15000;
const SYNC_MS = 15000;
const REPORT_MS = 1000;
const UART_CHARACTERS = 60000;

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map((element) => [element.id, element]));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let emulator;
let storage;
let screen;
let input;
let app = null;
// loading, ready, running, stopping or ended; style.css shows controls by it.
let state = 'loading';
// Set while this page holds changes not yet saved to IndexedDB.
let unsaved = false;
let timers = [];

function setState(next) {
  state = next;
  document.body.dataset.state = next;
  const running = state === 'running';
  input.enabled = running;
  ui.setup.disabled = state !== 'ready';
  ui.run.disabled = state !== 'ready' || !storage.firmware;
  for (const button of [ui.pause, ui.reset, ui.stop]) button.disabled = !running;
}
function setStatus(text) {
  ui.status.textContent = text;
}
/** Message over the screen, with an optional button below it. */
function showOverlay(text, label, action) {
  ui.message.textContent = text;
  ui.overlay.hidden = !text;
  ui.action.hidden = !label;
  ui.action.textContent = label ?? '';
  ui.action.onclick = action ?? null;
}
function fail(error) {
  console.error(error);
  setStatus('Помилка');
  showOverlay(String(error?.message ?? error));
}

function refreshSetup() {
  const { firmware } = storage;
  const resumes = storage.hasSession && !app;
  ui.firmwareName.textContent = firmware
    ? `${firmware.name} (${Math.round(firmware.size / 1024)} КіБ).${resumes ? ' Збережений сеанс буде продовжено.' : ''}`
    : 'Прошивку ще не обрано.';
  const { files, bytes } = storage.sdUsage();
  ui.sdSummary.textContent = `Файлів: ${files}, ${(bytes / 1048576).toFixed(1)} МіБ.`;
  setState('ready');
  if (firmware) showOverlay(firmware.name, 'Запустити', start);
  else showOverlay('Прошивку ще не обрано', 'Завантажити KeiraOS', installLatest);
}
/** Runs a setup step with the setup locked, then shows the result. */
async function change(step) {
  if (state !== 'ready') return;
  setState('loading');
  try {
    await step();
    refreshSetup();
  } catch (error) {
    setState('ready');
    fail(error);
  }
}
function installLatest() {
  return change(async () => {
    const language = ui.language.value;
    localStorage.setItem('lilka-language', language);
    const { tag, name, bytes } = await downloadLatest(language, (text) => {
      setStatus(text);
      showOverlay(text);
    });
    await storage.setFirmware(name, bytes);
    setStatus(`KeiraOS ${tag} готова`);
  });
}

async function start() {
  if (state !== 'ready' || !storage.firmware) return;
  setState('starting');
  setStatus('Запуск…');
  try {
    await startAudio(emulator.live);
    emulator.start({ ...storage.paths, app, threads: ui.threads.value });
  } catch (error) {
    setState('ended');
    fail(error);
    return;
  }
  setState('running');
  unsaved = true;
  showOverlay('');
  ui.screen.focus();
  screen.start();
  const report = reporter();
  timers = [
    setInterval(report, REPORT_MS),
    setInterval(readUart, REPORT_MS),
    // Flash writes are file writes; keep IndexedDB close behind them.
    setInterval(() => storage.save().catch(console.warn), SYNC_MS),
  ];
}
function stopTimers() {
  timers.forEach(clearInterval);
  timers = [];
}

function reporter() {
  const { live } = emulator;
  let last = { wall: performance.now(), guest: live.guestSeconds, drawn: screen.drawn };
  return () => {
    if (live.ended) {
      ended();
      return;
    }
    const now = { wall: performance.now(), guest: live.guestSeconds, drawn: screen.drawn };
    const seconds = (now.wall - last.wall) / 1000;
    const speed = Math.round((now.guest - last.guest) / seconds * 100);
    const fps = Math.round((now.drawn - last.drawn) / seconds);
    last = now;
    const paused = live.status === Status.PAUSED;
    setStatus(`${paused ? 'Пауза' : 'Працює'} · ${now.guest.toFixed(1)} с · ${speed}% · ${fps} к/с`);
    ui.pause.textContent = live.running ? 'Пауза' : 'Продовжити';
  };
}
/** The firmware or QEMU ended by itself. */
function ended() {
  const failed = emulator.live.status === Status.FAILED;
  stopTimers();
  screen.stop();
  readUart();
  setState('ended');
  setStatus(failed ? 'Помилка' : 'Зупинено');
  showOverlay(failed ? 'Не вдалося запустити:\n' + emulator.errors : 'Зупинено', 'Перезавантажити', () => location.reload());
  storage.save().then(() => (unsaved = false), console.warn);
}

const decoder = new TextDecoder();
function readUart() {
  const bytes = emulator.readUart();
  if (!bytes.length) return;
  const { uart } = ui;
  const atBottom = uart.scrollTop + uart.clientHeight >= uart.scrollHeight - 4;
  uart.textContent = (uart.textContent + decoder.decode(bytes, { stream: true })).slice(-UART_CHARACTERS);
  if (atBottom) uart.scrollTop = uart.scrollHeight;
}

function togglePause() {
  if (state === 'running') emulator.live.running = !emulator.live.running;
}
function reset() {
  if (state === 'running') emulator.reset();
}
// QEMU initializes once per process, like the desktop app: start over.
function restart() {
  unsaved = false;
  location.reload();
}
async function stop() {
  if (state !== 'running') return;
  setState('stopping');
  stopTimers();
  setStatus('Збереження…');
  showOverlay('Збереження…');
  emulator.requestStop();
  // Never reload before the board reports the end: a slow SD write keeps going,
  // and only the user may give up on it.
  const started = performance.now();
  let warned = false;
  while (!emulator.live.ended) {
    if (!warned && performance.now() - started > SAVE_WARNING_MS) {
      warned = true;
      setStatus('Збереження триває…');
      showOverlay('Запис SD-карти триває довше, ніж зазвичай. Сторінка оновиться, щойно він завершиться.',
        'Перезавантажити без збереження', () => {
          if (confirm('Зміни на SD-карті й у флеш-пам\'яті з останніх секунд буде втрачено. Перезавантажити?')) restart();
        });
    }
    await sleep(50);
  }
  screen.stop();
  readUart();
  await persist(emulator.live.status === Status.FINISHED && emulator.sdWritten);
}
/** Saves the stopped session to IndexedDB; reloads only once that worked. */
async function persist(sdWritten) {
  setStatus('Збереження в браузері…');
  showOverlay('Збереження в браузері…');
  try {
    await storage.save();
  } catch (error) {
    setStatus('Помилка збереження');
    showOverlay('Не вдалося записати дані в сховище браузера:\n' + String(error.message ?? error) +
      '\nНе закривайте сторінку: дані ще в ній.', 'Спробувати ще раз', () => persist(sdWritten));
    return;
  }
  unsaved = false;
  if (sdWritten) {
    restart();
    return;
  }
  setStatus('SD не збережено');
  showOverlay('Зміни на SD-карті не записано:\n' + (emulator.errors || 'емулятор завершився з помилкою') +
    '\nСтан флеш-пам\'яті збережено.', 'Перезавантажити', restart);
}

function exportSd() {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(zip(storage.sdEntries()));
  link.download = 'lilka-sd.zip';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

function bind() {
  ui.latest.addEventListener('click', installLatest);
  ui.firmware.addEventListener('change', () => {
    const [file] = ui.firmware.files;
    if (file) change(async () => storage.setFirmware(file.name, new Uint8Array(await file.arrayBuffer())));
  });
  ui.app.addEventListener('change', () => change(async () => {
    const [file] = ui.app.files;
    app = file ? new Uint8Array(await file.arrayBuffer()) : null;
    ui.appName.textContent = file ? file.name : 'Встановлюється в новий сеанс.';
  }));
  ui.sd.addEventListener('change', () => change(() => storage.addToSd([...ui.sd.files])));
  ui.sdExport.addEventListener('click', exportSd);
  ui.sdClear.addEventListener('click', () => {
    if (confirm('Видалити всі файли з SD-карти в цьому браузері?')) change(() => storage.clearSd());
  });
  ui.newSession.addEventListener('click', () => {
    if (storage.hasSession && confirm('Скинути збережений стан флеш-пам\'яті (налаштування, NVS)?')) {
      change(() => storage.dropSession());
    }
  });
  ui.threads.addEventListener('change', () => localStorage.setItem('lilka-threads', ui.threads.value));
  ui.run.addEventListener('click', start);
  ui.pause.addEventListener('click', togglePause);
  ui.reset.addEventListener('click', reset);
  ui.stop.addEventListener('click', stop);
  // Closing the tab now would lose what is not in IndexedDB yet.
  addEventListener('beforeunload', (event) => {
    if (unsaved) event.preventDefault();
  });
}

async function boot() {
  if (!crossOriginIsolated) {
    setStatus('Потрібна ізоляція сторінки');
    showOverlay('Браузер не ввімкнув SharedArrayBuffer. Відкрийте сторінку через HTTPS або localhost ' +
      '(сервер має надсилати заголовки COOP/COEP; web/serve.py робить це), а потім оновіть її.');
    return;
  }
  emulator = await Emulator.load();
  storage = await Storage.open(emulator.module);
  screen = new Screen(ui.screen, emulator.live);
  input = new Input(emulator.live, { p: togglePause, f5: reset });
  // For the browser console: counters of the running session, audio included.
  globalThis.lilkaStats = () => emulator.stats;
  // Two interpreter threads boot KeiraOS about 2.5x faster than one.
  ui.threads.value = localStorage.getItem('lilka-threads') ?? 'multi';
  ui.language.value = localStorage.getItem('lilka-language') ?? 'LANG_UK';
  bind();
  refreshSetup();
  setStatus('Готово');
}
boot().catch(fail);
