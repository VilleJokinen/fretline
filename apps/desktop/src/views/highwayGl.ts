/** WebGL2 highway renderer: one draw call for the notes, one for the board, one for the bar/beat lines. */
import {
  ATLAS_COLS,
  ATLAS_ROWS,
  FADE_MS,
  NOTE_STRIDE,
  PERSPECTIVE,
  buildLineInstances,
  buildNoteInstances,
  windowMs,
} from './highwayGeometry.ts';
import type { NoteTrack } from './noteTrack.ts';
import { STRING_COLORS, onStringColor } from './stringColors.ts';
import type { Timeline } from '../player/timeline.ts';

export interface HighwayColors {
  bg: string;
  lane: string;
  line: string;
  accent: string;
}

const PROJECT = /* glsl */ `
uniform vec2 uRes;
uniform float uNow;
uniform float uWindow;
uniform float uStrings;
const float K = ${PERSPECTIVE.toFixed(3)};
const float STRIKE = -0.62;   // NDC y of the strike line
const float HORIZON = 0.94;   // NDC y at the far end
float boardHalfW() { return min(0.92, 0.78 * uRes.y * 1.15 / uRes.x); }
// lane offset: board fractions from the centre (-0.5..0.5); depth: 0 at the strike line, 1 at the horizon.
vec4 place(float offset, float depth) {
  float scale = 1.0 / (1.0 + K * depth);
  float y = (1.0 - scale) / (1.0 - 1.0 / (1.0 + K));
  // w = 1/scale makes the rasteriser interpolate the glyph texture with the perspective.
  float w = 1.0 / scale;
  return vec4(offset * 2.0 * boardHalfW(), mix(STRIKE, HORIZON, y) * w, 0.0, w);
}
`;

const NOTE_VS = /* glsl */ `#version 300 es
precision highp float;
${PROJECT}
uniform vec3 uColors[8];
in vec4 aA; // timeMs, durMs, lane, glyph
in vec4 aB; // string, tie, darkText, unused
out vec2 vUv;
out vec2 vLocal;
out vec3 vColor;
out float vAlpha;
out float vHead;
out float vGlow;
out vec3 vText;

const vec2 CORNERS[6] = vec2[6](vec2(0,0), vec2(1,0), vec2(1,1), vec2(0,0), vec2(1,1), vec2(0,1));

void main() {
  int corner = gl_VertexID % 6;
  // The sustain is drawn first (vertices 0-5) so the head and its number sit on top of it.
  bool tail = gl_VertexID < 6;
  bool head = gl_VertexID >= 6 && aB.y < 0.5;
  vec2 c = CORNERS[corner];
  float t = aA.x;
  float dur = aA.y;
  float past = uNow - t;
  float endPast = uNow - (t + dur);
  float laneW = 1.0 / uStrings;
  float offset = (aA.z + 0.5) * laneW - 0.5;
  vec4 pos;
  float alpha = 1.0;
  vHead = 0.0;
  vGlow = (past >= 0.0 && endPast <= 0.0) ? 1.0 : 0.0;
  if (tail) {
    // Sustain: a thin bar from the note to its end; invisible for short notes.
    float d0 = max((t - uNow) / uWindow, -0.02);
    float d1 = min((t + dur - uNow) / uWindow, 1.05);
    if (dur < 120.0 || d1 <= d0 || endPast > ${FADE_MS.toFixed(1)}) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float d = mix(d0, d1, c.y);
    pos = place(offset + (c.x - 0.5) * laneW * 0.22, d);
    alpha = 0.55 * (1.0 - smoothstep(0.0, ${FADE_MS.toFixed(1)}, max(endPast, 0.0)));
  } else if (head) {
    float d0 = (t - uNow) / uWindow;
    if (d0 > 1.05 || past > ${FADE_MS.toFixed(1)}) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    float hd = 0.035;
    float d = d0 + (c.y - 0.5) * 2.0 * hd;
    pos = place(offset + (c.x - 0.5) * laneW * 0.8, d);
    alpha = 1.0 - smoothstep(0.0, ${FADE_MS.toFixed(1)}, max(past, 0.0));
    vHead = 1.0;
    float g = aA.w;
    float col = mod(g, ${ATLAS_COLS.toFixed(1)});
    float row = floor(g / ${ATLAS_COLS.toFixed(1)});
    vec2 cell = vec2(col, row);
    vUv = (cell + mix(vec2(0.08), vec2(0.92), vec2(c.x, 1.0 - c.y))) / vec2(${ATLAS_COLS.toFixed(1)}, ${ATLAS_ROWS.toFixed(1)});
  } else {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vLocal = c;
  vColor = uColors[int(aB.x)];
  vText = aB.z > 0.5 ? vec3(0.0) : vec3(1.0);
  vAlpha = alpha;
  gl_Position = pos;
}
`;

const NOTE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uAtlas;
in vec2 vUv;
in vec2 vLocal;
in vec3 vColor;
in float vAlpha;
in float vHead;
in float vGlow;
in vec3 vText;
out vec4 outColor;
void main() {
  vec3 col = vColor;
  if (vHead > 0.5) {
    // Rounded corners.
    vec2 p = abs(vLocal - 0.5) * 2.0;
    float r = 0.35;
    vec2 q = max(p - (1.0 - r), 0.0) / r;
    if (dot(q, q) > 1.0) discard;
    float g = texture(uAtlas, vUv).a;
    col = mix(col, vText, g);
    col = mix(col, vec3(1.0), vGlow * 0.25 * (1.0 - g));
  }
  outColor = vec4(col * vAlpha, vAlpha);
}
`;

const BOARD_VS = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const BOARD_FS = /* glsl */ `#version 300 es
precision highp float;
${PROJECT}
uniform vec3 uBg;
uniform vec3 uLane;
uniform vec3 uLine;
uniform vec3 uAccent;
uniform vec3 uColors[8];
out vec4 outColor;
void main() {
  vec2 ndc = gl_FragCoord.xy / uRes * 2.0 - 1.0;
  float yN = (ndc.y - STRIKE) / (HORIZON - STRIKE);
  vec3 col = uBg;
  float farScale = 1.0 / (1.0 + K);
  if (yN >= -0.02 && yN <= 1.0) {
    float scale = 1.0 - clamp(yN, 0.0, 1.0) * (1.0 - farScale);
    float u = ndc.x / (2.0 * boardHalfW() * scale) + 0.5;
    if (u >= 0.0 && u <= 1.0 && yN >= 0.0) {
      float lane = floor(u * uStrings);
      col = mix(uBg, uLane, 1.0);
      // Lane edges and the string in each lane's centre (string colour, dimmed).
      float f = fract(u * uStrings);
      float px = 1.0 / (uRes.x * 2.0 * boardHalfW() * scale / uStrings);
      float edge = min(f, 1.0 - f);
      col = mix(col, uLine, 1.0 - smoothstep(0.0, 1.5 * px, edge));
      float mid = abs(f - 0.5);
      int s = int(uStrings - lane);
      col = mix(col, uColors[s], 0.55 * (1.0 - smoothstep(0.0, 1.5 * px, mid)));
      // Fade toward the horizon.
      col = mix(col, uBg, smoothstep(0.7, 1.0, yN) * 0.7);
    }
  }
  // Strike line.
  float dy = abs(ndc.y - STRIKE);
  if (yN > -0.03 && yN < 1.0) col = mix(col, uAccent, 1.0 - smoothstep(0.0, 4.0 / uRes.y * 2.0, dy));
  outColor = vec4(col, 1.0);
}
`;

const LINE_VS = /* glsl */ `#version 300 es
precision highp float;
${PROJECT}
in vec2 aLine; // timeMs, kind (1 = bar)
out float vKind;
out float vAlpha;
const vec2 CORNERS[6] = vec2[6](vec2(0,0), vec2(1,0), vec2(1,1), vec2(0,0), vec2(1,1), vec2(0,1));
void main() {
  vec2 c = CORNERS[gl_VertexID];
  float d = (aLine.x - uNow) / uWindow;
  if (d < 0.0 || d > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float thick = aLine.y > 0.5 ? 0.004 : 0.0015;
  vec4 p = place(c.x - 0.5, d + (c.y - 0.5) * thick);
  vKind = aLine.y;
  vAlpha = 1.0 - smoothstep(0.7, 1.0, d);
  gl_Position = p;
}
`;

const LINE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec3 uLine;
uniform vec3 uText;
in float vKind;
in float vAlpha;
out vec4 outColor;
void main() {
  vec3 c = vKind > 0.5 ? uText : uLine;
  float a = (vKind > 0.5 ? 0.55 : 0.35) * vAlpha;
  outColor = vec4(c * a, a);
}
`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`highway shader: ${gl.getShaderInfoLog(sh)}`);
  return sh;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`highway program: ${gl.getProgramInfoLog(p)}`);
  return p;
}

function rgb(css: string): [number, number, number] {
  const c = document.createElement('canvas').getContext('2d')!;
  c.fillStyle = '#000';
  c.fillStyle = css;
  const m = /^#([0-9a-f]{6})$/i.exec(c.fillStyle);
  const n = m ? parseInt(m[1]!, 16) : 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class HighwayRenderer {
  private gl: WebGL2RenderingContext;
  private noteProg: WebGLProgram;
  private boardProg: WebGLProgram;
  private lineProg: WebGLProgram;
  private noteVao: WebGLVertexArrayObject;
  private lineVao: WebGLVertexArrayObject;
  private emptyVao: WebGLVertexArrayObject;
  private noteBuf: WebGLBuffer;
  private lineBuf: WebGLBuffer;
  private atlas: WebGLTexture;
  private noteCount = 0;
  private lineCount = 0;
  private strings = 6;
  private colors: HighwayColors = { bg: '#121417', lane: '#1a1d22', line: '#3a4049', accent: '#b36b00' };
  private readonly text: [number, number, number] = [1, 1, 1];

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.noteProg = program(gl, NOTE_VS, NOTE_FS);
    this.boardProg = program(gl, BOARD_VS, BOARD_FS);
    this.lineProg = program(gl, LINE_VS, LINE_FS);
    this.noteBuf = gl.createBuffer()!;
    this.lineBuf = gl.createBuffer()!;
    this.noteVao = gl.createVertexArray()!;
    this.lineVao = gl.createVertexArray()!;
    this.emptyVao = gl.createVertexArray()!;
    this.atlas = gl.createTexture()!;
    this.setupVaos();
    this.buildAtlas();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // premultiplied
  }

  private setupVaos(): void {
    const gl = this.gl;
    gl.bindVertexArray(this.noteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.noteBuf);
    const stride = NOTE_STRIDE * 4;
    const a = gl.getAttribLocation(this.noteProg, 'aA');
    const b = gl.getAttribLocation(this.noteProg, 'aB');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(a, 1);
    gl.enableVertexAttribArray(b);
    gl.vertexAttribPointer(b, 4, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(b, 1);
    gl.bindVertexArray(this.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    const l = gl.getAttribLocation(this.lineProg, 'aLine');
    gl.enableVertexAttribArray(l);
    gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(l, 1);
    gl.bindVertexArray(null);
  }

  /** Fret numbers 0–24 and × drawn once into a texture; sampled by the note fragment shader. */
  private buildAtlas(): void {
    const gl = this.gl;
    const cell = 64;
    const c = document.createElement('canvas');
    c.width = cell * ATLAS_COLS;
    c.height = cell * ATLAS_ROWS;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${cell * 0.62}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let g = 0; g <= 25; g++) {
      const x = (g % ATLAS_COLS) * cell + cell / 2;
      const y = Math.floor(g / ATLAS_COLS) * cell + cell / 2 + 2;
      ctx.fillText(g === 25 ? '×' : String(g), x, y);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  /** New song or track: upload the static note and line buffers. */
  setSong(track: NoteTrack | null, tl: Timeline | null): void {
    const gl = this.gl;
    const notes = track ? buildNoteInstances(track) : new Float32Array(0);
    // Dark text on the pale string colours.
    for (let i = 0; i < notes.length; i += NOTE_STRIDE) notes[i + 6] = onStringColor(notes[i + 4]!) === '#000000' ? 1 : 0;
    this.noteCount = notes.length / NOTE_STRIDE;
    this.strings = track?.strings ?? 6;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.noteBuf);
    gl.bufferData(gl.ARRAY_BUFFER, notes, gl.STATIC_DRAW);
    const lines = tl ? buildLineInstances(tl) : new Float32Array(0);
    this.lineCount = lines.length / 2;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, lines, gl.STATIC_DRAW);
  }

  setColors(c: HighwayColors): void {
    this.colors = c;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  /** Draw one frame at `ms` of song time with the song playing at `speed`. */
  draw(ms: number, speed: number): void {
    const gl = this.gl;
    const W = this.canvas.width;
    const H = this.canvas.height;
    gl.viewport(0, 0, W, H);
    const win = windowMs(speed);
    const colors = new Float32Array(8 * 3);
    STRING_COLORS.forEach((hex, i) => colors.set(rgb(hex), (i + 1) * 3));
    const set = (p: WebGLProgram) => {
      gl.useProgram(p);
      const u = (n: string) => gl.getUniformLocation(p, n);
      gl.uniform2f(u('uRes'), W, H);
      gl.uniform1f(u('uNow'), ms);
      gl.uniform1f(u('uWindow'), win);
      gl.uniform1f(u('uStrings'), this.strings);
      return u;
    };
    // Board: lanes, strings, strike line.
    let u = set(this.boardProg);
    gl.uniform3fv(u('uBg'), rgb(this.colors.bg));
    gl.uniform3fv(u('uLane'), rgb(this.colors.lane));
    gl.uniform3fv(u('uLine'), rgb(this.colors.line));
    gl.uniform3fv(u('uAccent'), rgb(this.colors.accent));
    gl.uniform3fv(u('uColors[0]'), colors);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    // Bar and beat lines.
    if (this.lineCount) {
      u = set(this.lineProg);
      gl.uniform3fv(u('uLine'), rgb(this.colors.line));
      gl.uniform3fv(u('uText'), this.text);
      gl.bindVertexArray(this.lineVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.lineCount);
    }
    // Notes: heads and sustain tails in one instanced draw (12 vertices per note).
    if (this.noteCount) {
      u = set(this.noteProg);
      gl.uniform3fv(u('uColors[0]'), colors);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.atlas);
      gl.uniform1i(u('uAtlas'), 0);
      gl.bindVertexArray(this.noteVao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 12, this.noteCount);
    }
    gl.bindVertexArray(null);
  }

  /** Number of notes uploaded (tests, debugging). */
  get notes(): number {
    return this.noteCount;
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteBuffer(this.noteBuf);
    gl.deleteBuffer(this.lineBuf);
    gl.deleteTexture(this.atlas);
    gl.deleteProgram(this.noteProg);
    gl.deleteProgram(this.boardProg);
    gl.deleteProgram(this.lineProg);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
