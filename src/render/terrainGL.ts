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

float vn(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y);
}
const mat2 R2 = mat2(.8,.6,-.6,.8);
float fbm(vec2 p){ float a=0.,k=.5; for(int i=0;i<4;i++){ a+=k*vn(p); p=R2*p*2.03+3.1; k*=.5; } return a; }

void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y-gl_FragCoord.y);
  vec2 p = uCam + (px - uRes*.5)/uScale;
  vec2 edge = min(p, SZ-p);
  float inside = smoothstep(-.02, .02, min(edge.x, edge.y)*uScale);
  vec3 ink = vec3(.028,.036,.042);
  if(inside <= 0.){
    // Past the edge of the scan there is only haze.
    float fr = exp(-max(-edge.x, -edge.y)*uScale*.012);
    o = vec4(ink + vec3(.040,.052,.060)*fr*(.5+.7*fbm(p*.06+uTime*.01)), 1.); return;
  }
  vec3 s = surf(p);
  vec2 wob = vec2(sin(p.y*2.1+p.x*.9)+sin(p.y*4.7), sin(p.x*2.3-p.y*.7)+sin(p.x*5.1))*.22;
  vec4 g = texture(uG, (p+wob)/SZ);
  float rv = texture(uR, p/SZ).r;
  vec4 d = texture(uD, p/SZ);
  float e = clamp((s.z-60.)/900., 0., 1.);
  float near = smoothstep(4., 12., uScale);
  float fine = smoothstep(9., 24., uScale);

  // Rock with some grain of its own, which only shows once you are close enough to see it.
  float n1 = fbm(p*.35), n2 = fbm(p*1.7+9.), n3 = fbm(p*5.5);
  vec2 bp = R2*p*1.9; float b0 = fbm(bp);
  vec2 bump = vec2(b0-fbm(bp+R2*vec2(.3,0)), b0-fbm(bp+R2*vec2(0,.3)))*mix(9.,30.,near);
  float rough = .55 + .9*g.b + .3*e;
  vec3 nrm = normalize(vec3(-(s.xy + bump*rough)*.055, 1.));
  float sun = dot(nrm, normalize(vec3(-.62,-.58,.52)));
  float lit = clamp(.16 + 1.02*max(sun,0.), 0., 1.5);
  float slope = length(s.xy);

  vec3 rock = mix(vec3(.205,.212,.215), vec3(.262,.258,.250), n2);
  vec3 moss = mix(vec3(.140,.172,.118), vec3(.205,.222,.142), n2);
  vec3 ash  = vec3(.47,.50,.52);
  float green = smoothstep(.34,.62,n1 + .25*(1.-e)) * (1.-smoothstep(16.,42.,slope)) * (1.-smoothstep(.30,.62,e));
  vec3 c = mix(rock, moss, green*.9);
  c = mix(c, ash, smoothstep(.50,.92,e + (n1-.5)*.35) * (1.-.45*smoothstep(18.,46.,slope)));

  // Ground cover
  vec2 tp = R2*p*2.4 + (vec2(n1,n2)-.5)*2.6;
  vec2 cell = floor(tp); vec2 fr = fract(tp) - .5;
  float rnd = hash(cell);
  vec2 off = (vec2(rnd, hash(cell+7.3)) - .5)*.62;
  float px2 = 2.4/uScale;
  float wood = smoothstep(.3,.7,g.g + (n2-.5)*.4);
  if(wood > 0.){
    float r = .20+.18*rnd;
    float crown = 1. - smoothstep(r, r+px2+.05, length(fr-off));
    float top = 1. - smoothstep(r*.2, r, length(fr-off+vec2(.10,.10)));
    vec3 canopy = vec3(.070,.098,.078);
    c = mix(c, mix(canopy*1.2, mix(canopy*.7, canopy*(1.1+1.5*top), crown), near), wood*.82);
  }
  float scree = smoothstep(.3,.7,g.b);
  if(scree > 0.){
    vec2 q = fr-off*.7; float stone = 1.-smoothstep(.15+.18*rnd,.18+.18*rnd+px2, abs(q.x)+abs(q.y)*1.3);
    vec3 grit = vec3(.31,.30,.285)*(.72+.6*n3);
    c = mix(c, mix(grit, grit*(.72+.75*stone), near), scree*.8);
  }
  float ruin = smoothstep(.3,.7,g.a);
  if(ruin > 0.){
    // Footings of buildings that are no longer there.
    vec2 bc = floor(p*.9+.3); vec2 bq = abs(fract(p*.9+.3)-.5);
    float hs = hash(bc+3.7); vec2 half_ = vec2(.20+.22*hash(bc), .20+.22*hs);
    float box = max(bq.x-half_.x, bq.y-half_.y);
    float wall = (1.-smoothstep(0.,1.6/uScale+.015,abs(box)))*step(.28,hs);
    c = mix(c, vec3(.190,.180,.172)*(.8+.5*n2), ruin*.6);
    c += vec3(.30,.27,.23)*wall*ruin*mix(.35,.75,near);
  }
  c *= lit*mix(1.62,1.18,smoothstep(.25,.6,e));
  c *= mix(1., .82+.36*n3, fine*.8);

  // Worn paths: trodden earth
  float tr = smoothstep(.05,.80,d.r + (n3-.5)*.14*near);
  c = mix(c, vec3(.300,.262,.205)*(.45+.65*lit), tr*.78);

  // Water. The texture holds depth inside the channel, fading to nothing at the bank.
  float w = smoothstep(.10, .10+.25/max(1.,uScale*.35), rv);
  if(rv > .01){
    float rip = fbm(vec2(p.x*2.2-uTime*.10, p.y*2.2+uTime*.16)+n1*2.);
    float deep = smoothstep(.25,.75,rv);
    vec3 wc = mix(vec3(.225,.285,.305), vec3(.060,.098,.122), deep);
    float glint = smoothstep(.56,.74,rip)*(.45+.55*near);
    wc += vec3(.40,.47,.50)*glint*mix(.42,.20,deep);
    c = mix(c, wc, w*.94);
    c += vec3(.38,.44,.46)*smoothstep(.02,.12,rv)*(1.-smoothstep(.12,.30,rv))*.38;
  }

  // Contours, laid over the land like a readout: three weights that hand over as you zoom.
  float c100 = contour(s, 100., 1.1);
  float c20 = contour(s, 20., .5);
  float c5 = contour(s, 5., .35);
  float k20 = smoothstep(1.6, 5., uScale), k5 = smoothstep(16., 30., uScale);
  vec3 line = mix(vec3(.52,.70,.78), vec3(.86,.93,.96), e);
  float scan = c100*.30 + c20*.135*k20 + c5*.07*k5;
  c += line*scan*(1.-.6*w);

  // Low mist, drifting
  float mist = fbm(p*.045 + vec2(uTime*.006, uTime*.0025));
  mist = smoothstep(.40,.78,mist + .16*(1.-smoothstep(.0,.34,e)) - .12*smoothstep(.25,.6,e));
  c = mix(c, vec3(.42,.47,.50), mist*.30*(1.-.35*fine));

  // BT ground: tar welling up, with a dull sheen crawling over it
  if(d.a > .01){
    float bn = fbm(p*.30 + vec2(uTime*.018,-uTime*.012));
    float bt = smoothstep(.20,.62, d.a*(.45+1.05*bn));
    c = mix(c, vec3(.010,.011,.014), bt*.80);
    float vein = 1.-smoothstep(.0,.045,abs(fbm(p*.42+bn*1.7+vec2(uTime*.022,uTime*.015))-.5));
    c += vec3(.23,.19,.12)*vein*bt*.40;
  }

  // Timefall: the land goes dark and wet under it, with rain falling across
  if(d.b > .01){
    float edge_ = d.b*(.72+.56*fbm(p*.22 + vec2(-uTime*.05, uTime*.02)));
    float r = smoothstep(.10,.62,edge_);
    vec2 q = vec2(px.x + px.y*.22, px.y);
    float col = hash(vec2(floor(q.x/3.), 4.));
    float streak = step(.62,col)*smoothstep(.72,1.,fract(q.y/170. + col*13. - uTime*(1.5+col)));
    float grey = dot(c, vec3(.30,.55,.15));
    c = mix(c, vec3(grey)*vec3(.44,.50,.57) + vec3(.012,.017,.024), r*.86);
    c += vec3(.50,.58,.64)*streak*r*.30;
    float rim = smoothstep(.05,.14,edge_)*(1.-smoothstep(.14,.30,edge_));
    c += (.5+.5*cos(6.283*(edge_*3.6+vec3(.0,.33,.67))))*rim*.055;
  }

  // Reference grid, 5 km apart, marked only where the lines cross
  vec2 gd = abs(fract(p/50.+.5)-.5)*50.*uScale;
  float cross_ = (1.-smoothstep(.0,1.1,min(gd.x,gd.y)))*(1.-smoothstep(5.,8.,max(gd.x,gd.y)));
  c += vec3(.55,.68,.74)*cross_*.6;

  // Scanner sweep, and the reveal on a new game
  float sweep = mod(uTime*11., 900.) - 40.;
  float sd = p.x - sweep;
  float trail_ = sd < 0. ? exp(sd*.075) : 0.;
  c += line*(c20*k20*.5+c100*.5)*trail_*.42 + vec3(.55,.76,.86)*exp(-sd*sd*3.)*.16;
  if(uIntro < 1.){
    float r = length(p - uCam)/420.;
    float f = uIntro*1.25;
    float edgeG = exp(-pow((r-f)*26.,2.));
    c = mix(ink, c, smoothstep(f, f-.10, r)) + line*edgeG*(.25+c20)*.8*(1.-uIntro);
  }
  // A cold grade, and a little shade towards the corners
  c = mix(vec3(dot(c,vec3(.3,.55,.15))), c, .86)*vec3(.94,1.,1.05);
  vec2 v = (gl_FragCoord.xy/uRes-.5);
  c *= 1.-.42*dot(v,v);
  o = vec4(mix(ink, c, inside), 1.);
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
    const tint = [[38, 42, 38], [20, 28, 23], [58, 57, 54], [44, 41, 38], [62, 76, 82], [20, 32, 40]];
    for (let j = 0; j < c.height; j++)
      for (let i = 0; i < c.width; i++) {
        const k = ((j / 3) | 0) * W + ((i / 3) | 0);
        const r = k + 1 < N ? k + 1 : k;
        const d = k + W < N ? k + W : k;
        const on = Math.floor(t.h[k] / 25) !== Math.floor(t.h[r] / 25) || Math.floor(t.h[k] / 25) !== Math.floor(t.h[d] / 25);
        const g = tint[t.ground[k]];
        const o = (j * c.width + i) * 4;
        im.data[o] = g[0] + (on ? 30 : 0);
        im.data[o + 1] = g[1] + (on ? 40 : 0);
        im.data[o + 2] = g[2] + (on ? 45 : 0);
        im.data[o + 3] = 255;
      }
    x.putImageData(im, 0, 0);
    this.flat = c;
    this.ok = true;
  }
}
