import { Ground, H, N, W, type Terrain } from '../sim/terrain';

/**
 * The scanned land. Contours are worked out per pixel from a smooth surface through the height grid,
 * so they stay sharp at any zoom.
 */
const RIVER_K = 3;
/** Draws the river courses into a finer grid, brightest mid-channel. */
function riverMap(t: Terrain): Uint8Array {
  const w = W * RIVER_K;
  const h = H * RIVER_K;
  const out = new Uint8Array(w * h);
  for (const c of t.courses)
    for (let j = 3; j < c.length; j += 3) {
      const len = Math.hypot(c[j] - c[j - 3], c[j + 1] - c[j - 2]);
      const n = Math.max(1, Math.ceil(len * 4));
      for (let k = 0; k < n; k++) {
        const f = k / n;
        const x = (c[j - 3] + (c[j] - c[j - 3]) * f) * RIVER_K;
        const y = (c[j - 2] + (c[j + 1] - c[j - 2]) * f) * RIVER_K;
        const z = c[j - 1] + (c[j + 2] - c[j - 1]) * f;
        const r = (z < 0.75 ? 0.35 + 0.35 * z : 0.62 + 3.2 * (z - 0.75)) * RIVER_K;
        for (let yy = Math.max(0, Math.floor(y - r - 1)); yy <= Math.min(h - 1, y + r + 1); yy++)
          for (let xx = Math.max(0, Math.floor(x - r - 1)); xx <= Math.min(w - 1, x + r + 1); xx++) {
            const d = Math.hypot(xx + 0.5 - x, yy + 0.5 - y);
            const v = Math.min(1, Math.max(0, (r + 0.5 - d) / r)) * (0.35 + 0.65 * z) * 255;
            if (v > out[yy * w + xx]) out[yy * w + xx] = v;
          }
      }
    }
  return out;
}

const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uH;     // metres
uniform sampler2D uG;     // unused, forest, scree, ruins
uniform sampler2D uR;     // river shape at three times the detail
uniform sampler2D uD;     // trail, unused, rain, hazard
uniform vec2 uRes;
uniform vec2 uCam;
uniform float uScale;     // pixels per cell
uniform float uTime;
uniform float uIntro;
out vec4 o;
const vec2 SZ = vec2(${W}.,${H}.);

float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float th(ivec2 c){ return texelFetch(uH, clamp(c, ivec2(0), ivec2(SZ)-1), 0).r; }

// Cubic B-spline surface: returns gradient in xy, height in z.
vec3 surf(vec2 p){
  vec2 q = p - .5; ivec2 i = ivec2(floor(q)); vec2 f = q - vec2(i);
  vec2 f2 = f*f, f3 = f2*f;
  vec4 wx = vec4((1.-f.x)*(1.-f.x)*(1.-f.x), 3.*f3.x-6.*f2.x+4., -3.*f3.x+3.*f2.x+3.*f.x+1., f3.x)/6.;
  vec4 wy = vec4((1.-f.y)*(1.-f.y)*(1.-f.y), 3.*f3.y-6.*f2.y+4., -3.*f3.y+3.*f2.y+3.*f.y+1., f3.y)/6.;
  vec4 dx = vec4(-(1.-f.x)*(1.-f.x), 3.*f2.x-4.*f.x, -3.*f2.x+2.*f.x+1., f2.x)*.5;
  vec4 dy = vec4(-(1.-f.y)*(1.-f.y), 3.*f2.y-4.*f.y, -3.*f2.y+2.*f.y+1., f2.y)*.5;
  vec3 r = vec3(0.);
  for(int y=0;y<4;y++){
    vec4 h = vec4(th(i+ivec2(-1,y-1)), th(i+ivec2(0,y-1)), th(i+ivec2(1,y-1)), th(i+ivec2(2,y-1)));
    float a = dot(h,wx), b = dot(h,dx);
    r += vec3(b*wy[y], a*dy[y], a*wy[y]);
  }
  return r;
}

// Line where height crosses a multiple of step. Fades out where lines would run together.
float contour(vec3 s, float step, float w){
  float g = max(length(s.xy), .02);
  float gap = step/g*uScale;
  float d = abs(fract(s.z/step - .5) - .5)*step/g*uScale;
  float l = 1. - smoothstep(w*.5, w*.5+1., d);
  return mix(.16, l, smoothstep(2.5, 7., gap));
}

void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y);
  vec2 p = uCam + (px - uRes*.5)/uScale;
  vec2 edge = min(p, SZ-p);
  float inside = smoothstep(-.02, .02, min(edge.x, edge.y)*uScale);
  vec3 ink = vec3(.016,.035,.050);
  if(inside <= 0.){
    float fr = exp(-max(-edge.x, -edge.y)*uScale*.05);
    o = vec4(ink*.6 + vec3(.02,.07,.09)*fr, 1.); return;
  }
  vec3 s = surf(p);
  // Nudge the lookup so patches of cover have ragged edges instead of grid steps.
  vec2 wob = vec2(sin(p.y*2.1+p.x*.9)+sin(p.y*4.7), sin(p.x*2.3-p.y*.7)+sin(p.x*5.1))*.22;
  vec4 g = texture(uG, (p+wob)/SZ);
  float rv = texture(uR, p/SZ).r;
  vec4 d = texture(uD, p/SZ);
  float e = clamp((s.z-60.)/900., 0., 1.);

  vec3 low = vec3(.07,.37,.43), mid = vec3(.20,.66,.66), high = vec3(.80,.90,.98);
  vec3 line = e < .35 ? mix(low, mid, e/.35) : mix(mid, high, (e-.35)/.65);
  float shade = dot(normalize(vec3(-s.xy*.035, 1.)), normalize(vec3(-.5,-.65,.55)));
  vec3 c = ink + vec3(.012,.040,.050)*(shade*1.5 - .35) + vec3(.02,.035,.05)*e;

  // Ground cover: marks up close, a wash of colour from far away.
  float near = smoothstep(5., 11., uScale);
  vec2 cell = floor(p*2.); vec2 fr = fract(p*2.) - .5;
  float rnd = hash(cell);
  vec2 off = (vec2(rnd, hash(cell+7.3)) - .5)*.5;
  float px2 = 2./uScale;
  if(g.g > .3){
    float dotm = 1. - smoothstep(.10, .10+px2, length(fr-off) - .06*rnd);
    c += vec3(.05,.20,.13)*mix(.24, dotm*.95+.10, near)*smoothstep(.3,.7,g.g);
  }
  if(g.b > .3){
    vec2 q = fr-off; float a = abs(q.x)*1.7+q.y;
    float tri = (1.-smoothstep(.02,.02+px2,abs(a-.12)))*step(-.16,q.y)*step(q.y,.14);
    c += vec3(.20,.17,.15)*mix(.24, tri*.9+.10, near)*smoothstep(.3,.7,g.b);
  }
  if(g.a > .3){
    vec2 q = abs(fract(p*1.5+hash(floor(p*1.5))*.3)-.5);
    float sq = 1.-smoothstep(.0,px2*.9,abs(max(q.x,q.y)-.27));
    c += vec3(.20,.11,.16)*mix(.24, sq*.6+.10, near)*smoothstep(.3,.7,g.a);
  }

  // Contours: three weights that hand over as you zoom.
  float c100 = contour(s, 100., 1.5);
  float c20 = contour(s, 20., .7);
  float c5 = contour(s, 5., .4);
  float k20 = smoothstep(1.6, 4., uScale), k5 = smoothstep(16., 30., uScale);
  c += line*(c100*.62 + c20*.34*k20 + c5*.13*k5);

  // Water. The texture holds depth inside the channel, fading to nothing at the bank.
  float w = smoothstep(.10, .10+.25/max(1.,uScale*.35), rv);
  if(rv > .01){
    float flow = .5+.5*sin(s.z*2.2 + uTime*1.8);
    vec3 wc = mix(vec3(.05,.24,.44), vec3(.09,.35,.86), smoothstep(.25,.75,rv));
    c = mix(c, wc*(.66+.22*flow*near) + ink, w*.88);
    c += vec3(.16,.46,.66)*smoothstep(.02,.12,rv)*(1.-smoothstep(.12,.26,rv))*.55;
  }

  // Worn paths
  c += vec3(.55,.46,.30)*smoothstep(.04,.75,d.r)*.42;
  // Reference grid, 5 km apart
  vec2 gd = abs(fract(p/50.+.5)-.5)*50.*uScale;
  c += vec3(.08,.20,.24)*(1.-smoothstep(.0,1.2,min(gd.x,gd.y)))*.5;

  // Scanner sweep, and the reveal on a new game
  float sweep = mod(uTime*9., 760.) - 40.;
  float sd = p.x - sweep;
  c += line*c20*.5*exp(-sd*sd*.02);
  if(uIntro < 1.){
    float r = length(p - uCam)/420.;
    float f = uIntro*1.25;
    float edgeG = exp(-pow((r-f)*26.,2.));
    c = c*smoothstep(f, f-.08, r) + line*edgeG*.8*(1.-uIntro);
  }
  o = vec4(c*inside, 1.);
}`;

export class TerrainGL {
  private gl: WebGL2RenderingContext | null;
  private prog!: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private texG: WebGLTexture | null = null;
  private texD: WebGLTexture | null = null;
  private dyn = new Uint8Array(N * 4);
  private flat: HTMLCanvasElement | null = null;
  ok = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!this.gl) return;
    const gl = this.gl;
    const sh = (t: number, src: string) => {
      const s = gl.createShader(t)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    this.prog = gl.createProgram()!;
    gl.attachShader(this.prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(this.prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(this.prog);
    if (!gl.getProgramParameter(this.prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.prog) ?? 'link');
    gl.useProgram(this.prog);
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(this.prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    for (const n of ['uH', 'uG', 'uD', 'uR', 'uRes', 'uCam', 'uScale', 'uTime', 'uIntro']) this.u[n] = gl.getUniformLocation(this.prog, n);
    this.ok = true;
  }

  private tex(unit: number, linear: boolean) {
    const gl = this.gl!;
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    const f = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  setTerrain(t: Terrain) {
    const cover = new Uint8Array(N * 4);
    for (let i = 0; i < N; i++) {
      cover[4 * i] = Math.round(t.river[i] * 255);
      cover[4 * i + 1] = t.ground[i] === Ground.Forest ? 255 : 0;
      cover[4 * i + 2] = t.ground[i] === Ground.Scree ? 255 : 0;
      cover[4 * i + 3] = t.ground[i] === Ground.Ruins ? 255 : 0;
    }
    if (!this.gl) {
      this.fallback(t);
      return;
    }
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.tex(0, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, W, H, 0, gl.RED, gl.FLOAT, t.h);
    this.texG = this.tex(1, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, cover);
    this.tex(3, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, W * RIVER_K, H * RIVER_K, 0, gl.RED, gl.UNSIGNED_BYTE, riverMap(t));
    this.texD = this.tex(2, true);
    this.dyn.fill(0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.dyn);
    void this.texG;
  }

  /** Uploads the layers that change: trails, rain and hazards. */
  setDynamic(trail: Float32Array, rain?: Float32Array, hazard?: Float32Array) {
    if (!this.gl || !this.texD) return;
    const d = this.dyn;
    for (let i = 0; i < N; i++) {
      d[4 * i] = trail[i] * 255;
      d[4 * i + 2] = rain ? rain[i] * 255 : 0;
      d[4 * i + 3] = hazard ? hazard[i] * 255 : 0;
    }
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.texD);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, d);
  }

  draw(cx: number, cy: number, scale: number, time: number, intro: number) {
    const { width, height } = this.canvas;
    if (!this.gl) {
      const c = this.canvas.getContext('2d');
      if (!c || !this.flat) return;
      c.fillStyle = '#04090d';
      c.fillRect(0, 0, width, height);
      c.drawImage(this.flat, width / 2 - cx * scale, height / 2 - cy * scale, W * scale, H * scale);
      return;
    }
    const gl = this.gl;
    gl.viewport(0, 0, width, height);
    gl.uniform1i(this.u.uH, 0);
    gl.uniform1i(this.u.uG, 1);
    gl.uniform1i(this.u.uD, 2);
    gl.uniform1i(this.u.uR, 3);
    gl.uniform2f(this.u.uRes, width, height);
    gl.uniform2f(this.u.uCam, cx, cy);
    gl.uniform1f(this.u.uScale, scale);
    gl.uniform1f(this.u.uTime, time);
    gl.uniform1f(this.u.uIntro, intro);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Plain picture for browsers without WebGL2. */
  private fallback(t: Terrain) {
    const c = document.createElement('canvas');
    c.width = W * 3;
    c.height = H * 3;
    const x = c.getContext('2d')!;
    const im = x.createImageData(c.width, c.height);
    const tint = [[8, 22, 28], [9, 34, 30], [30, 30, 32], [34, 24, 34], [16, 60, 100], [24, 80, 190]];
    for (let j = 0; j < c.height; j++)
      for (let i = 0; i < c.width; i++) {
        const k = ((j / 3) | 0) * W + ((i / 3) | 0);
        const r = k + 1 < N ? k + 1 : k;
        const d = k + W < N ? k + W : k;
        const on = Math.floor(t.h[k] / 25) !== Math.floor(t.h[r] / 25) || Math.floor(t.h[k] / 25) !== Math.floor(t.h[d] / 25);
        const g = tint[t.ground[k]];
        const o = (j * c.width + i) * 4;
        im.data[o] = g[0] + (on ? 24 : 0);
        im.data[o + 1] = g[1] + (on ? 70 : 0);
        im.data[o + 2] = g[2] + (on ? 74 : 0);
        im.data[o + 3] = 255;
      }
    x.putImageData(im, 0, 0);
    this.flat = c;
    this.ok = true;
  }
}
