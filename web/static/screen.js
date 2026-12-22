/** Draws the board's picture on a canvas whenever it changes. */
export class Screen {
  constructor(canvas, live) {
    this.live = live;
    this.context = canvas.getContext('2d', { alpha: false });
    this.image = this.context.createImageData(live.layout.width, live.layout.height);
    this.shown = 0;
    this.drawn = 0;
    this.request = 0;
    this.tick = () => {
      this.draw();
      this.request = requestAnimationFrame(this.tick);
    };
  }
  start() { this.request = requestAnimationFrame(this.tick); }
  stop() {
    cancelAnimationFrame(this.request);
    this.draw();
  }
  draw() {
    const { live } = this;
    const frame = live.frame;
    if (frame === this.shown || frame & 1) return;
    this.image.data.set(live.pixels);
    // The board writes a frame between two counter increments; retry a torn copy.
    if (live.frame !== frame) return;
    this.context.putImageData(this.image, 0, 0);
    this.shown = frame;
    this.drawn += 1;
  }
}
