// Firmware, flash state and SD card of the session: files in the emulator's
// memory, mirrored to IndexedDB.
const PERSIST = '/persist';
const FIRMWARE = PERSIST + '/firmware.bin';
const FIRMWARE_INFO = PERSIST + '/firmware.json';
const SESSION = PERSIST + '/session';
const FLASH = SESSION + '/flash.bin';
const SD = PERSIST + '/sd';

export class Storage {
  static async open({ FS, IDBFS }) {
    const storage = new Storage(FS);
    FS.mkdirTree(PERSIST);
    FS.mount(IDBFS, {}, PERSIST);
    await storage.sync(true);
    FS.mkdirTree(SD);
    FS.mkdirTree(SESSION);
    return storage;
  }
  constructor(FS) {
    this.FS = FS;
    this.paths = { firmware: FIRMWARE, session: SESSION, sd: SD };
  }

  sync(populate) {
    return new Promise((resolve, reject) =>
      this.FS.syncfs(populate, (error) => (error ? reject(error) : resolve())));
  }
  save() { return this.sync(false); }
  exists(path) { return this.FS.analyzePath(path).exists; }

  /** Name and size of the chosen firmware, or null. */
  get firmware() {
    if (!this.exists(FIRMWARE)) return null;
    const info = this.exists(FIRMWARE_INFO) ? JSON.parse(this.FS.readFile(FIRMWARE_INFO, { encoding: 'utf8' })) : {};
    return { name: info.name ?? 'firmware.bin', size: info.size ?? this.FS.stat(FIRMWARE).size };
  }
  async setFirmware(name, bytes) {
    this.FS.writeFile(FIRMWARE, bytes);
    this.FS.writeFile(FIRMWARE_INFO, JSON.stringify({ name, size: bytes.length }));
    // A different base firmware starts a fresh flash image.
    await this.dropSession();
  }

  get hasSession() { return this.exists(FLASH); }
  async dropSession() {
    if (this.hasSession) this.FS.unlink(FLASH);
    await this.save();
  }

  async addToSd(files) {
    for (const file of files) {
      // webkitRelativePath starts with the chosen folder's own name.
      const relative = (file.webkitRelativePath || file.name).split('/').slice(1).join('/') || file.name;
      if (relative.split('/').some((part) => part.startsWith('.'))) continue;
      const path = SD + '/' + relative;
      this.FS.mkdirTree(path.slice(0, path.lastIndexOf('/')));
      this.FS.writeFile(path, new Uint8Array(await file.arrayBuffer()));
    }
    await this.save();
  }
  async clearSd() {
    this.removeTree(SD);
    await this.save();
  }
  sdUsage() {
    let files = 0;
    let bytes = 0;
    this.walk(SD, (path) => {
      files += 1;
      bytes += this.FS.stat(path).size;
    });
    return { files, bytes };
  }
  /** [name, bytes] of every file on the card. */
  sdEntries() {
    const entries = [];
    this.walk(SD, (path, name) => entries.push([name, this.FS.readFile(path)]));
    return entries;
  }

  list(directory) {
    return this.FS.readdir(directory).filter((name) => name !== '.' && name !== '..');
  }
  isDirectory(path) { return this.FS.isDir(this.FS.stat(path).mode); }
  walk(directory, visit, prefix = '') {
    for (const name of this.list(directory)) {
      const path = directory + '/' + name;
      if (this.isDirectory(path)) this.walk(path, visit, prefix + name + '/');
      else visit(path, prefix + name);
    }
  }
  removeTree(directory) {
    for (const name of this.list(directory)) {
      const path = directory + '/' + name;
      if (this.isDirectory(path)) {
        this.removeTree(path);
        this.FS.rmdir(path);
      } else {
        this.FS.unlink(path);
      }
    }
  }
}
