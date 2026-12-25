// Rendu : cible HDR multi-échantillonnée, bloom, étalonnage, caméra tactile, qualité adaptative.
import { bin } from '../bin.js';
import * as THREE from '../../vendor/three.min.js';
import { fill } from './pbr.js';

const FS = `varying vec2 v; void main(){ v = uv; gl_Position = vec4( position.xy, 0., 1. ); }`;
const pass = (frag, u) =>
  new THREE.ShaderMaterial({
    vertexShader: FS,
    fragmentShader: frag,
    uniforms: u,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending
  });
export const QUALITY = {
  basse: { dpr: 1.25, msaa: 0, shadow: 1024, sh: 2, bloom: 0, grass: 0.25, scenery: 0.55, fx: 0.5 },
  moyenne: { dpr: 1.75, msaa: 2, shadow: 1536, sh: 2, bloom: 3, grass: 0.6, scenery: 0.8, fx: 0.8 },
  haute: { dpr: 2.25, msaa: 4, shadow: 2048, sh: 1, bloom: 4, grass: 1, scenery: 1, fx: 1 }
};

/** rappels exécutés avant chaque rendu avec le moteur en argument (tri des décors visibles, dérive des nuages) */
export const before = new Set();
/** lumière du moment, partagée avec le terrain, les décors et la météo ; dir pointe vers le soleil */
export const sky = {
  dir: new THREE.Vector3(0, 1, 0),
  sun: new THREE.Color(1, 1, 1),
  night: 0,
  T: null,
  time: { value: 0 }, // horloge des nuages et de l'eau, en secondes (uniforme partagé)
  height: null, // relief de la carte ouverte, posé par buildTerrain
  skin: null, // fiche du thème en cours
  map: null
};

export class Engine {
  constructor(canvas, quality = 'haute') {
    this.canvas = canvas;
    const r = (this.r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false; // cadence des ombres réglée par la qualité (voir render)
    this.still = 0;
    r.toneMapping = THREE.NoToneMapping;
    r.info.autoReset = false;
    r.setClearColor(0x0c0f0e);
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(34, 1, 0.5, 140);
    this.q = QUALITY[quality];
    this.qName = quality;
    this.scale = 1;
    this.frames = [];
    this.shake = 0;
    this.flash = 0;
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.scene.add(this.sun, this.sun.target);
    this.shadowMap();
    this.pm = new THREE.PMREMGenerator(r);
    this.envs = {};
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.qs = new THREE.Scene();
    this.qs.add(this.quad);
    this.qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const V2 = () => new THREE.Vector2();
    this.mDown = pass(
      `varying vec2 v; uniform sampler2D t; uniform vec2 px; uniform float th; vec3 s(vec2 o){ return min( texture2D( t, v + o * px ).rgb, vec3( 24. ) ); }
      void main(){ vec3 a = s(vec2(0.))*4. + s(vec2(-1.,-1.)) + s(vec2(1.,-1.)) + s(vec2(-1.,1.)) + s(vec2(1.,1.)); a /= 8.; if ( th > 0. ) { float l = max( a.r, max( a.g, a.b ) ); a *= smoothstep( th, th * 2.2, l ); } gl_FragColor = vec4( a, 1. ); }`,
      { t: { value: null }, px: { value: V2() }, th: { value: 0 } }
    );
    this.mUp = pass(
      `varying vec2 v; uniform sampler2D t, b; uniform vec2 px; uniform float k; void main(){ vec3 a = vec3( 0. ); a += texture2D( t, v + px * vec2( -1., 0. ) * 2. ).rgb + texture2D( t, v + px * vec2( 1., 0. ) * 2. ).rgb + texture2D( t, v + px * vec2( 0., 2. ) ).rgb + texture2D( t, v + px * vec2( 0., -2. ) ).rgb; a += 2. * ( texture2D( t, v + px * vec2( -1., 1. ) ).rgb + texture2D( t, v + px * vec2( 1., 1. ) ).rgb + texture2D( t, v + px * vec2( 1., -1. ) ).rgb + texture2D( t, v + px * vec2( -1., -1. ) ).rgb ); gl_FragColor = vec4( texture2D( b, v ).rgb + a / 12. * k, 1. ); }`,
      { t: { value: null }, b: { value: null }, px: { value: V2() }, k: { value: 1 } }
    );
    this.mOut = pass(
      `varying vec2 v; uniform sampler2D t, b; uniform float bl, ex, sat, con, vig, time, flash, dmg, pause, moon; uniform vec3 tint; uniform vec2 asp;
      // courbe à trois segments (pied, partie droite, épaule) : les couleurs moyennes gardent leur éclat, les blancs s'arrondissent sans brûler
      vec3 film( vec3 x ) { vec3 w0 = 1. - smoothstep( 0., .20, x ), w2 = step( .50, x ), w1 = 1. - w0 - w2; return .20 * pow( max( x, 0. ) / .20, vec3( 1.22 ) ) * w0 + x * w1 + ( 1. - .50 * exp( -( x - .50 ) / .50 ) ) * w2; }
      void main(){ vec3 c = texture2D( t, v ).rgb; if ( bl > 0. ) c += texture2D( b, v ).rgb * bl; c *= ex * tint * ( 1. + flash ); vec2 q = ( v - .5 ) * asp; float vg = 1. - vig * smoothstep( .35, 1.15, length( q ) ); c *= vg; float pk = max( c.r, max( c.g, c.b ) ); vec3 hu = film( vec3( pk ) ) * c / max( pk, 1e-4 ); c = mix( film( c ), hu, .35 );   // un peu de teinte d'origine rendue aux tons vifs
        float l = dot( c, vec3( .2126, .7152, .0722 ) ), ch = max( c.r, max( c.g, c.b ) ) - min( c.r, min( c.g, c.b ) ); c = mix( vec3( l ), c, ( 1. + ( sat - 1. ) * ( 1.4 - ch ) ) * ( 1. - pause * .7 ) ); if ( moon > 0. ) c = mix( c, vec3( .62 * c.r + .02 * l, .80 * c.g, .96 * c.b + .34 * c.g ), moon * ( 1. - smoothstep( .10, .45, c.r - c.b ) ) );   // de nuit, les couleurs froides virent au clair de lune, les feux restent chauds
        c = pow( max( c, 0. ), vec3( 1. / 2.2 ) ); c = mix( vec3( .5 ), c, con ); c = mix( c, c * vec3( .97, 1., 1.03 ), 1. - l );
        c = mix( c, vec3( .55, .03, .01 ), dmg * smoothstep( .45, 1.1, length( q ) ) * .7 ); c *= 1. - pause * .35; float g = fract( sin( dot( gl_FragCoord.xy + fract( time ) * 61., vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); c += ( g - .5 ) * .014; gl_FragColor = vec4( c, 1. ); }`,
      {
        t: { value: null },
        b: { value: null },
        bl: { value: 0.5 },
        ex: { value: 1 },
        sat: { value: 1 },
        con: { value: 1 },
        vig: { value: 0.5 },
        time: { value: 0 },
        flash: { value: 0 },
        dmg: { value: 0 },
        pause: { value: 0 },
        moon: { value: 0 },
        tint: { value: new THREE.Vector3(1, 1, 1) },
        asp: { value: V2() }
      }
    );
    this.clock = this.down = this.up = this.topT = this.m0 = this.vain = this.next = 0;
    this.top = 1;
    this.base = 16.7;
    this.idles = [];
    this.heavy = false;
    this.target = new THREE.Vector3(5, 0, 9);
    this.goal = { x: 5, z: 9, dist: 30, az: 0 };
    this.cur = { x: 5, z: 9, dist: 34, az: 0 };
    this.insets = { t: 60, b: 120, l: 0, r: 0 };
    this.user = false;
    this.free = null;
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    this.v = new THREE.Vector3();
    canvas.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      this.lost = true;
      this.onlost && this.onlost();
    });
    this.resize();
  }
  /** relief du niveau (x, z) => hauteur ; null = sol plat. Fourni par le terrain ouvert, sauf si la scène en pose un autre */
  get heightAt() {
    return this._height || sky.height;
  }
  set heightAt(f) {
    this._height = f;
  }
  setQuality(n) {
    this.qName = n;
    this.q = QUALITY[n];
    this.scale = 1;
    this.shadowMap();
    this.d = 0; // recrée les cibles sans recadrer la caméra
    this.still = 0;
    this.resize();
  }
  /** carte d'ombre : seule sa profondeur sert ; l'image que three y joint tient sur un octet par point au lieu de quatre (12 Mo de moins en 2048) */
  shadowMap() {
    const s = this.sun.shadow,
      n = this.q.shadow;
    s.mapSize.set(n, n);
    if (s.map && s.map.width === n) return;
    if (s.map) s.map.dispose();
    const d = new THREE.DepthTexture(n, n, THREE.UnsignedIntType);
    d.compareFunction = THREE.LessEqualCompare;
    d.minFilter = d.magFilter = THREE.LinearFilter;
    s.map = new THREE.WebGLRenderTarget(n, n, { format: THREE.RedFormat, depthTexture: d });
  }
  async env(name) {
    if (this.envs[name]) return this.envs[name];
    const a = new Uint16Array(await bin(`assets/env/${name}.bin`)),
      W = 256,
      H = 128,
      d = new Uint16Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      d[i * 4] = a[i * 3];
      d[i * 4 + 1] = a[i * 3 + 1];
      d[i * 4 + 2] = a[i * 3 + 2];
      d[i * 4 + 3] = 15360;
    }
    // ligne 0 = haut du ciel : retourner pour OpenGL
    const f = new Uint16Array(d.length);
    for (let y = 0; y < H; y++) f.set(d.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4);
    const t = new THREE.DataTexture(f, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
    t.mapping = THREE.EquirectangularReflectionMapping;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.colorSpace = THREE.LinearSRGBColorSpace;
    t.needsUpdate = true;
    const e = this.pm.fromEquirectangular(t).texture;
    t.dispose();
    return (this.envs[name] = e);
  }
  async setTime(T) {
    const n = (this.tn = (this.tn || 0) + 1),
      env = await this.env(T.env);
    if (n !== this.tn) return; // une carte plus récente a pris la main pendant le chargement
    this.T = T;
    this.scene.environment = env;
    this.scene.environmentIntensity = T.ei;
    this.scene.fog = new THREE.FogExp2(T.fog, T.fogD * 0.55);
    this.r.setClearColor(T.fog);
    this.sun.color.set(T.sun);
    this.sun.intensity = T.si;
    fill.value
      .set(T.sun)
      .lerp(new THREE.Color(1, 1, 1), 0.5)
      .multiplyScalar(T.night ? 0.2 + 0.06 * (1 - T.night) : 0.05 + T.si * 0.06);
    const a = (T.az * Math.PI) / 180,
      e = (T.el * Math.PI) / 180,
      L = 34;
    this.sun.target.position.set(5, 0, 9);
    this.sun.position.set(5 + Math.sin(a) * Math.cos(e) * L, Math.sin(e) * L, 9 - Math.cos(a) * Math.cos(e) * L);
    sky.dir.copy(this.sun.position).sub(this.sun.target.position).normalize();
    sky.sun.copy(this.sun.color).multiplyScalar(T.si);
    sky.night = T.night || 0;
    sky.T = T;
    const c = this.sun.shadow.camera;
    c.left = -13;
    c.right = 13;
    c.top = 14;
    c.bottom = -14;
    c.near = 4;
    c.far = 70;
    c.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 1.6;
    this.sun.shadow.intensity = T.night ? 0.8 : 0.92;
    const u = this.mOut.uniforms;
    u.ex.value = T.exp;
    this.grade = [T.sat, T.con];
    this.setLook(this.vivid);
    u.tint.value.set(...T.tint);
    u.moon.value = T.moon || 0;
    u.vig.value = T.vig ?? (T.night ? 0.45 : 0.26);
    u.bl.value = T.night ? 0.75 : 0.45;
    this.th = T.night ? 0.95 : 1.6;
    this.still = 0;
  }
  /** étalonnage : couleurs vives, ou rendu sobre façon reportage de guerre */
  setLook(vivid) {
    this.vivid = vivid !== false;
    const [s, c] = this.grade || [1, 1],
      u = this.mOut.uniforms;
    u.sat.value = this.vivid ? s : s * 0.62;
    u.con.value = this.vivid ? c : c * 1.04;
    this.dirty = true;
  }
  resize() {
    const W = this.canvas.clientWidth || innerWidth,
      H = this.canvas.clientHeight || innerHeight,
      d = Math.min(devicePixelRatio || 1, this.q.dpr) * this.scale;
    if (W === this.w && H === this.h && d === this.d) return;
    const re = W !== this.w || H !== this.h;
    this.w = W;
    this.h = H;
    this.d = d;
    this.dirty = true;
    this.r.setPixelRatio(d);
    this.r.setSize(W, H, false);
    const w = Math.max(2, Math.floor(W * d)),
      h = Math.max(2, Math.floor(H * d)),
      o = { type: THREE.HalfFloatType, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, depthBuffer: false };
    this.rt && this.rt.dispose();
    this.rt = new THREE.WebGLRenderTarget(w, h, { ...o, depthBuffer: true, resolveDepthBuffer: false, samples: this.q.msaa });
    (this.mips || []).forEach(m => m.forEach(x => x.dispose()));
    this.mips = [];
    for (let i = 1; i <= this.q.bloom; i++) {
      const a = Math.max(2, w >> (i + (i > 0 ? 0 : 0))),
        b = Math.max(2, h >> i);
      this.mips.push([new THREE.WebGLRenderTarget(a, b, o), new THREE.WebGLRenderTarget(a, b, o)]);
    }
    this.cam.aspect = W / H;
    this.mOut.uniforms.asp.value.set(Math.min(1.2, Math.max(0.75, W / H)), 1);
    if (re) this.fit();
  }
  // ---------------------------------------------------------- caméra
  place(c = this.cur) {
    const p = this.pitchFor(c.dist),
      s = this.shake > 0 ? this.shake * 0.1 : 0,
      r = () => (Math.random() - 0.5) * s;
    this.cam.position.set(
      c.x + Math.sin(c.az) * Math.cos(p) * c.dist + r(),
      Math.sin(p) * c.dist + r(),
      c.z + Math.cos(c.az) * Math.cos(p) * c.dist + r()
    );
    this.cam.lookAt(c.x, 0, c.z);
  }
  pitchFor(d) {
    const f = this.fitDist || 30;
    return (this.land ? 0.93 : 1.09) - Math.max(0, Math.min(1, ((f - d) / f) * 1.35)) * 0.22;
  }
  /** cadre toute la carte dans la zone libre de l'écran ; en paysage la caméra regarde la carte de côté */
  fit() {
    const land = this.w > this.h * 1.05;
    this.land = land;
    this.cam.fov = land ? 26 : 34;
    this.cam.updateProjectionMatrix();
    const g = this.goal,
      az = land ? Math.PI / 2 : 0,
      { t, b, l, r } = this.insets,
      X0 = -1 + (2 * l) / this.w,
      X1 = 1 - (2 * r) / this.w,
      Y0 = -1 + (2 * b) / this.h,
      Y1 = 1 - (2 * t) / this.h;
    const P = land
        ? [
            [-0.7, -1.2],
            [10.7, -1.2],
            [-0.7, 18.6],
            [10.7, 18.6]
          ]
        : [
            [-0.45, -0.9],
            [10.45, -0.9],
            [-0.45, 18.7],
            [10.45, 18.7]
          ],
      sv = { ...this.cur },
      c = { x: 5, z: 9, dist: 30, az };
    const bb = () => {
      this.place(c);
      this.cam.updateMatrixWorld();
      let x0 = 9,
        x1 = -9,
        y0 = 9,
        y1 = -9;
      for (const [x, z] of P) {
        this.v.set(x, 0, z).project(this.cam);
        x0 = Math.min(x0, this.v.x);
        x1 = Math.max(x1, this.v.x);
        y0 = Math.min(y0, this.v.y);
        y1 = Math.max(y1, this.v.y);
      }
      return { x0, x1, y0, y1 };
    };
    const sh = this.shake;
    this.shake = 0;
    let lo = 8,
      hi = 70;
    for (let i = 0; i < 18; i++) {
      c.dist = (lo + hi) / 2;
      this.fitDist = c.dist;
      let q;
      for (let k = 0; k < 4; k++) {
        q = bb();
        const ex = (q.x0 + q.x1) / 2 - (X0 + X1) / 2,
          ey = (q.y0 + q.y1) / 2 - (Y0 + Y1) / 2,
          hh = Math.tan((this.cam.fov * Math.PI) / 360) * c.dist,
          dx = ex * hh * this.cam.aspect,
          dy = (ey * hh) / Math.sin(this.pitchFor(c.dist));
        if (land) {
          c.z -= dx;
          c.x -= dy;
        } else {
          c.x += dx;
          c.z -= dy;
        }
      }
      q.x1 - q.x0 <= X1 - X0 && q.y1 - q.y0 <= Y1 - Y0 ? (hi = c.dist) : (lo = c.dist);
    }
    c.dist = hi;
    this.fitDist = hi;
    this.home = { ...c };
    Object.assign(g, c);
    this.shake = sh;
    Object.assign(this.cur, sv);
    if (!this.user) Object.assign(this.cur, c);
    this.user = false;
  }
  reset() {
    Object.assign(this.goal, this.home);
    this.user = false;
  }
  zoomAt(k, sx, sy) {
    const g = this.goal,
      d0 = g.dist,
      p = this.pick(sx, sy, this.goal),
      d = Math.max(9, Math.min(this.fitDist * 1.12, d0 * k));
    g.dist = d;
    if (p) {
      const f = 1 - d / d0;
      g.x += (p.x - g.x) * f;
      g.z += (p.z - g.z) * f;
    }
    this.clamp();
    this.user = true;
  }
  pan(dx, dy) {
    const g = this.goal,
      hh = (2 * Math.tan((this.cam.fov * Math.PI) / 360) * g.dist) / this.h,
      rx = -dx * hh,
      ry = (-dy * hh) / Math.sin(this.pitchFor(g.dist)),
      c = Math.cos(g.az),
      s = Math.sin(g.az);
    g.x += rx * c + ry * s;
    g.z += -rx * s + ry * c;
    this.clamp();
    this.user = true;
  }
  rotate(a) {
    this.goal.az += a;
    this.user = true;
  }
  clamp() {
    const g = this.goal,
      m = this.home || g;
    g.x = Math.max(Math.min(-1, m.x), Math.min(Math.max(11, m.x), g.x));
    g.z = Math.max(Math.min(-1, m.z), Math.min(Math.max(19, m.z), g.z));
  }
  /** point du sol sous l'écran ; from : autre position de caméra (sol plat, pour le zoom) */
  pick(sx, sy, from) {
    if (from) {
      const sh = this.shake;
      this.shake = 0;
      this.place(from);
      this.cam.updateMatrixWorld();
      this.shake = sh;
    }
    this.ray.setFromCamera({ x: (sx / this.w) * 2 - 1, y: -((sy / this.h) * 2 - 1) }, this.cam);
    const R = this.ray.ray,
      o = R.intersectPlane(this.plane, new THREE.Vector3());
    if (from) {
      this.place();
      this.cam.updateMatrixWorld();
    } else if (this.heightAt && o && R.direction.y < -0.05) {
      // relief : on descend le long du rayon jusqu'à la première surface touchée, puis on affine
      const p = this.v,
        at = y => R.at((y - R.origin.y) / R.direction.y, p),
        in_ = y => y <= Math.max(-0.1, this.heightAt(at(y).x, p.z) || 0);
      let a = Math.min(4, R.origin.y),
        b = a;
      while (b > -0.12 && !in_(b)) {
        a = b;
        b -= 0.12;
      }
      for (let i = 0; i < 6; i++) {
        const m = (a + b) / 2;
        in_(m) ? (b = m) : (a = m);
      }
      o.copy(at(b));
    }
    return o;
  }
  toScreen(x, y, z, o = {}) {
    this.v.set(x, y, z).project(this.cam);
    o.x = (this.v.x * 0.5 + 0.5) * this.w;
    o.y = (-this.v.y * 0.5 + 0.5) * this.h;
    o.on = this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1;
    return o;
  }
  update(dt) {
    sky.time.value += dt;
    if (this.next) {
      // changement de résolution décidé par adapt() : à faire juste avant un rendu, sinon l'image clignote en noir
      this.scale = this.next;
      this.next = 0;
      this.resize();
    }
    const c = this.cur,
      g = this.goal,
      k = 1 - Math.exp(-dt * 11);
    if (this.free) Object.assign(c, this.free);
    else for (const q of ['x', 'z', 'dist', 'az']) c[q] += (g[q] - c[q]) * k;
    this.shake = Math.max(0, this.shake - dt * 2.6 * (1 + this.shake));
    this.place();
    const u = this.mOut.uniforms;
    u.time.value = (u.time.value + dt) % 100;
    u.flash.value = Math.max(0, u.flash.value - dt * 3.2);
    u.dmg.value = Math.max(0, u.dmg.value - dt * 1.4);
  }
  _blit(m, rt) {
    this.quad.material = m;
    this.r.setRenderTarget(rt);
    this.r.render(this.qs, this.qc);
  }
  render() {
    const r = this.r;
    for (const f of before) f(this);
    r.info.reset();
    r.shadowMap.needsUpdate = this.still++ % this.q.sh === 0;
    this.dirty = false;
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(this.scene, this.cam);
    const M = this.mips,
      o = this.mOut.uniforms;
    if (M.length) {
      let src = this.rt;
      for (let i = 0; i < M.length; i++) {
        const u = this.mDown.uniforms;
        u.t.value = src.texture;
        u.px.value.set(1 / src.width, 1 / src.height);
        u.th.value = i ? 0 : this.th;
        this._blit(this.mDown, M[i][0]);
        src = M[i][0];
      }
      let up = M[M.length - 1][0];
      for (let i = M.length - 2; i >= 0; i--) {
        const u = this.mUp.uniforms;
        u.t.value = up.texture;
        u.b.value = M[i][0].texture;
        u.px.value.set(1 / up.width, 1 / up.height);
        u.k.value = 1;
        this._blit(this.mUp, M[i][1]);
        up = M[i][1];
      }
      o.b.value = up.texture;
      if (this._bl === undefined || this._bl !== o.bl.value) this._bl = o.bl.value;
    } else o.b.value = null;
    const bl = o.bl.value;
    if (!M.length) o.bl.value = 0;
    else o.bl.value = (bl / M.length) * 1.6;
    o.t.value = this.rt.texture;
    this._blit(this.mOut, null);
    o.bl.value = bl;
  }
  /**
   * Résolution adaptative : baisse ou remonte la résolution interne selon le temps d'image réel.
   * `base` est la cadence naturelle de l'écran, mesurée quand rien n'est dessiné : en économie d'énergie Safari
   * plafonne à 30 images par seconde, et baisser la résolution n'y changerait rien.
   */
  adapt(ms) {
    const f = this.frames;
    this.clock += ms;
    f.push(ms);
    if (f.length < 90) return;
    f.sort((a, b) => a - b);
    const m = f[54],
      b = this.base;
    f.length = 0;
    let s = this.scale;
    this.heavy = m > Math.max(24, b * 1.35);
    if (this.heavy) {
      // une hausse suivie d'un ralentissement : ce palier est trop lourd, on l'évite pendant deux minutes
      if (this.up && this.clock - this.up < 8000) {
        this.top = Math.max(0.55, s - 0.05);
        this.topT = this.clock;
      }
      if (!this.m0) {
        this.m0 = m;
        this.s0 = s;
        this.vain = 0;
      } else if (m > this.m0 * 0.93) this.vain++;
      else {
        this.m0 = m;
        this.vain = 0;
      }
      if (this.vain >= 4) {
        // quatre baisses sans aucun gain : la cadence est imposée, retour à la netteté de départ
        this.base = m;
        this.m0 = 0;
        s = this.s0;
      } else s = Math.max(0.55, s - 0.1);
      this.down = this.clock;
    } else {
      this.m0 = 0;
      const top = this.topT && this.clock - this.topT < 120000 ? this.top : 1;
      if (m < Math.max(17.6, b * 1.06) && s < top && this.clock - this.down > 10000) {
        s = Math.min(top, s + 0.05);
        this.up = this.clock;
      }
    }
    if (s !== this.scale) this.next = s;
  }
  /** cadence de l'écran quand rien n'est dessiné (menus, pause) */
  idle(ms) {
    const f = this.idles;
    f.push(ms);
    if (f.length < 30) return;
    f.sort((a, b) => a - b);
    this.base = Math.min(50, f[15]);
    f.length = 0;
  }
}
