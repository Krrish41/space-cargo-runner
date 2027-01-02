import { launch } from '../lib/launch';
import type { PaintLook } from '../lib/paints';
import { FRAGMENT, VERTEX } from './shader';

/** Where things are in the pictures of the hangar, as a share of their width and height. */
export interface Plate {
  image: HTMLImageElement;
  gate: [x: number, y: number];
  gateHalf: [width: number, height: number];
  floor: number;
  /** How much larger than needed it is drawn, and how far down the window the gate then is. */
  scale: number;
  gateAt: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the page wants to see. The renderer moves there by itself. */
export interface View {
  /** The place for the ship, or null if it waits in the background. */
  ship: Box | null;
  title: { box: Box; picture: HTMLCanvasElement } | null;
  color: string;
  paint?: PaintLook;
  dim: number;
}

const SHIP_SHAPE = 664 / 1020;
/** In the run the ship is seen from above: longer, and with other margins around its picture. */
const SHAPE_ABOVE = 1.12;
const WIDTH_ABOVE = 0.75;
const LAUNCH_MS = 1250;
const INTRO_MS = 1500;
const SHARPEST = 1.5;
/** If one picture takes longer than this, it is drawn with fewer pixels. */
const GOOD_MS = 10;
/** With fewer pixels than this share, the still pictures look better. */
const BLURRIEST = 0.35;

const mix = (from: number, to: number, share: number) => from + (to - from) * share;
const rgb = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255);
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (from: number, to: number, value: number) => {
  const share = clamp((value - from) / (to - from));
  return share * share * (3 - 2 * share);
};

/** Only the test build may draw the hangar without a graphics chip, with ?dock in the address. */
const ANY_COMPUTER = import.meta.env.VITE_E2E === '1' && window.location.search.includes('dock');

/** Draws the ship in its hangar. Throws if the browser has no WebGL, or no graphics chip for it. */
export class DockRenderer {
  private canvas: HTMLCanvasElement;
  private plate: Plate;
  /** One picture instead of a moving one. */
  private still: boolean;
  private tooSlow: () => void;
  private gl: WebGLRenderingContext;
  private places = new Map<string, WebGLUniformLocation | null>();
  private view: View = { ship: null, title: null, color: '#00ffcc', dim: 0 };
  private titlePicture: HTMLCanvasElement | null = null;
  private now = { x: 0, y: 0, width: 0, title: 0, dim: 0, color: [0, 1, 0.8], painted: 0, thrust: 0.32, ready: false };
  private pointer = { x: 0, y: 0, toX: 0, toY: 0 };
  private frame = 0;
  private last = 0;
  private began = 0;
  private launchedAt = 0;
  private onLaunched: (() => void) | null = null;
  private quality = 1;
  private measured = false;

  constructor(canvas: HTMLCanvasElement, plate: Plate, ship: HTMLImageElement, still: boolean, tooSlow: () => void) {
    this.canvas = canvas;
    this.plate = plate;
    this.still = still;
    this.tooSlow = tooSlow;
    const gl = canvas.getContext('webgl', {
      alpha: true, antialias: false, depth: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !ANY_COMPUTER,
    });
    if (!gl) throw new Error('No WebGL');
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', tooSlow);
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'The hangar cannot be drawn');
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'The hangar cannot be drawn');
    gl.useProgram(program);
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i += 1) {
      const { name } = gl.getActiveUniform(program, i)!;
      this.places.set(name, gl.getUniformLocation(program, name));
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);

    this.texture(0, 'plate', plate.image);
    this.texture(1, 'ship', ship);
    this.texture(2, 'title', null);
  }

  show(view: View): void {
    this.view = view;
    this.endLaunch();
    if (view.title && view.title.picture !== this.titlePicture) {
      this.titlePicture = view.title.picture;
      this.texture(2, 'title', view.title.picture);
    }
    this.start();
  }

  usePlate(plate: Plate): void {
    if (plate === this.plate) return;
    this.plate = plate;
    this.texture(0, 'plate', plate.image);
  }

  /** From -1 to 1, seen from the middle of the window. */
  point(x: number, y: number): void {
    this.pointer.toX = x;
    this.pointer.toY = y;
  }

  /** Flies out through the gate, to the place of the ship in the run. The canvas is empty at the end. */
  launch(done: () => void): void {
    this.launchedAt = performance.now();
    this.onLaunched = done;
    launch.shown = 0;
    this.start();
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.endLaunch();
  }

  private endLaunch(): void {
    this.launchedAt = 0;
    this.onLaunched = null;
    launch.shown = 1;
  }

  destroy(): void {
    this.stop();
    this.canvas.removeEventListener('webglcontextlost', this.tooSlow);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  private start(): void {
    if (this.frame) return;
    this.last = performance.now();
    if (!this.began) this.began = this.last;
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (time: number) => {
    this.frame = 0;
    const passed = Math.min(100, Math.max(0, time - this.last));
    this.last = time;
    const flight = this.launchedAt ? clamp((time - this.launchedAt) / LAUNCH_MS) : 0;
    this.draw(time, passed, flight);
    if (!this.measured) {
      this.measured = true;
      if (!ANY_COMPUTER && !this.keepsUp()) {
        this.tooSlow();
        return;
      }
    }
    if (flight >= 1) {
      const done = this.onLaunched;
      this.stop();
      done?.();
      return;
    }
    // With reduced motion there is one picture, drawn again only if something has changed.
    if (!this.still || flight > 0) this.frame = requestAnimationFrame(this.tick);
  };

  /**
   * How long one picture takes decides how many pixels it gets. False if the still pictures are the better choice.
   * The time between two frames would say nothing: a window behind another one gets one frame per second.
   */
  private keepsUp(): boolean {
    const { gl } = this;
    const pixel = new Uint8Array(4);
    let shortest = Infinity;
    for (let i = 0; i < 3; i += 1) {
      const start = performance.now();
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // waits until it is drawn
      shortest = Math.min(shortest, performance.now() - start);
    }
    this.quality = Math.min(1, Math.sqrt(GOOD_MS / shortest));
    return this.quality >= BLURRIEST;
  }

  private draw(time: number, passed: number, flight: number): void {
    const { gl, canvas, view, now, pointer, plate } = this;
    const { clientWidth: windowWidth, clientHeight: windowHeight } = canvas;
    if (!windowWidth || !windowHeight) return;
    const density = Math.min(window.devicePixelRatio || 1, SHARPEST) * this.quality;
    const width = Math.round(windowWidth * density);
    const height = Math.round(windowHeight * density);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }

    // The picture covers the window, with something left on every side for the movement.
    const { naturalWidth, naturalHeight } = plate.image;
    const cover = Math.max(windowWidth / naturalWidth, windowHeight / naturalHeight) * plate.scale;
    const plateWidth = naturalWidth * cover;
    const plateHeight = naturalHeight * cover;
    const plateX = (windowWidth - plateWidth) / 2;
    const spare = plateHeight * 0.027;
    const plateY = Math.min(-spare, Math.max(windowHeight - plateHeight + spare, windowHeight * plate.gateAt - plateHeight * plate.gate[1]));
    const gateX = plateX + plateWidth * plate.gate[0];
    const gateY = plateY + plateHeight * plate.gate[1];
    const floor = plateY + plateHeight * plate.floor;

    const share = this.still || !now.ready ? 1 : 1 - Math.exp(-passed / 170);
    const place = view.ship ?? { x: windowWidth * 0.2, y: windowHeight * 0.28, width: windowWidth * 0.6, height: windowHeight * 0.5 };
    const shipWidth = Math.min(place.width, place.height / SHIP_SHAPE);
    now.x = mix(now.x, place.x + place.width / 2, share);
    now.y = mix(now.y, place.y + place.height / 2, share);
    now.width = mix(now.width, shipWidth, share);
    now.dim = mix(now.dim, view.dim, share);
    const wanted = rgb(view.color);
    now.painted = mix(now.painted, view.paint ? 1 : 0, share);
    if (view.paint) this.paint = view.paint;
    now.color = now.color.map((value, i) => mix(value, wanted[i], share));
    now.ready = true;

    const lampShare = this.still ? 1 : 1 - Math.exp(-passed / 110);
    pointer.x = mix(pointer.x, pointer.toX, lampShare);
    pointer.y = mix(pointer.y, pointer.toY, lampShare);

    const intro = this.still ? 1 : clamp((time - this.began) / INTRO_MS);
    now.title = view.title ? mix(now.title, 1, this.still ? 1 : 1 - Math.exp(-passed / 380)) : mix(now.title, 0, share);

    // The camera flies through the gate behind the ship, which drops to its place in the run on the way.
    // That place can move, because the visitor steers already.
    const away = smooth(0.08, 0.78, flight);
    if (this.launchedAt) launch.shown = smooth(0.72, 0.8, flight);
    const zoom = 1 + Math.pow(flight, 2.6) * 7;
    const clock = this.still ? 8 : time / 1000;
    const bob = this.still ? 0 : Math.sin(clock * 1.3) * windowHeight * 0.006;
    const shipX = mix(now.x - pointer.x * now.width * 0.05, launch.x, away);
    const shipY = mix(now.y + bob - pointer.y * now.width * 0.02, launch.y, away);
    const shipNow = mix(now.width, launch.size * WIDTH_ABOVE, away);
    now.thrust = flight ? Math.min(2.1, 0.32 + flight * 7) : mix(now.thrust, 0.32, share);

    const set = (name: string, ...values: number[]) => {
      const at = this.places.get(name) ?? null;
      const pixels = values.map((value) => value * density);
      if (pixels.length === 2) gl.uniform2f(at, pixels[0], pixels[1]);
      else gl.uniform1f(at, pixels[0]);
    };
    const plain = (name: string, value: number) => gl.uniform1f(this.places.get(name) ?? null, value);
    set('size', windowWidth, windowHeight);
    set('plateAt', plateX, plateY);
    set('plateSize', plateWidth, plateHeight);
    set('gate', gateX, gateY);
    set('gateHalf', plateWidth * plate.gateHalf[0], plateHeight * plate.gateHalf[1]);
    set('floorAt', floor);
    set('lamp', (pointer.x * 0.5 + 0.5) * windowWidth, (pointer.y * 0.5 + 0.5) * windowHeight);
    set('shipAt', shipX, shipY);
    set('shipSize', shipNow, shipNow * mix(SHIP_SHAPE, SHAPE_ABOVE, away));
    const title = view.title?.box ?? this.titleBox;
    if (view.title) this.titleBox = view.title.box;
    set('titleAt', title.x, title.y);
    set('titleSize', title.width, title.height);
    gl.uniform2f(this.places.get('pointer') ?? null, pointer.x, pointer.y);
    gl.uniform3f(this.places.get('color') ?? null, now.color[0], now.color[1], now.color[2]);
    plain('painted', this.paint ? now.painted : 0);
    if (this.paint) {
      const { hull, shine } = this.paint;
      for (const [name, value] of [['hullFrom', hull[0]], ['hullTo', hull[1]], ['shine', shine]]) gl.uniform3fv(this.places.get(name) ?? null, rgb(value));
    }
    plain('time', clock % 600);
    plain('roll', -pointer.x * 0.05 * (1 - flight));
    plain('zoom', zoom);
    plain('launch', flight);
    plain('thrust', now.thrust);
    plain('titleOn', view.title ? Math.max(0, now.title) : Math.min(0.55, now.title));
    plain('dim', now.dim);
    plain('power', 0.35 + 0.65 * intro);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Stays while the colour fades after a paint was taken off. */
  private paint: PaintLook | null = null;
  private titleBox: Box = { x: 0, y: 0, width: 1, height: 1 };

  private texture(unit: number, name: string, source: TexImageSource | null): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.uniform1i(this.places.get(name) ?? null, unit);
  }
}
