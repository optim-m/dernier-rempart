// Rendu : cible HDR multi-échantillonnée, bloom, étalonnage, ombres cadrées sur ce qu'on voit, charge adaptée à l'appareil. Caméra : voir camera.js.
import { bin } from '../bin.js';
import * as THREE from '../../vendor/three.min.js';
import { fill } from './pbr.js';
import { View } from './camera.js';
import { Ciel } from './ciel.js';
import { mood } from './lod.js';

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
/**
 * Paliers : dpr = finesse interne (points par point d'écran), px = plafond de points de l'image, sh = une ombre toutes les sh images.
 * La résolution interne, la cadence des ombres et fx baissent encore d'eux-mêmes si l'appareil peine (voir LOAD).
 */
export const QUALITY = {
  basse: { dpr: 1.35, px: 0.75e6, msaa: 2, shadow: 1024, sh: 2, bloom: 3, grass: 0.25, scenery: 0.55, fx: 0.5 },
  moyenne: { dpr: 1.75, px: 1.3e6, msaa: 2, shadow: 1536, sh: 2, bloom: 3, grass: 0.6, scenery: 0.8, fx: 0.8 },
  haute: { dpr: 2.25, px: 2.2e6, msaa: 4, shadow: 2048, sh: 1, bloom: 4, grass: 1, scenery: 1, fx: 1 }
};
/**
 * Allègement progressif : [résolution interne, images entre deux ombres en plus, part de fx.k]. D'abord la résolution (elle change sans rien
 * réallouer, donc sans à-coup, et allège toutes les fumées superposées), puis les ombres, puis fx.k : fumées, morceaux et corps au sol,
 * distance des soldats détaillés. Le dernier cran est un secours : image plus douce, mais la bataille reste jouable.
 */
export const LOAD = [
  [1, 0, 1],
  [0.92, 0, 1],
  [0.85, 0, 1],
  [0.79, 0, 1],
  [0.79, 1, 1],
  [0.73, 1, 1],
  [0.73, 1, 0.8],
  [0.68, 1, 0.65],
  [0.62, 2, 0.6],
  [0.56, 2, 0.5],
  [0.5, 3, 0.35]
];
const FX0 = 6, // premier cran qui soulage le processeur
  VITE = 10, // images d'une fenêtre courte : si presque toutes sont en retard, on n'attend pas la fin des quarante
  RECUL = 120000; // un cran qui vient d'échouer est mis de côté deux minutes, puis deux fois plus à chaque nouvel échec (ms)
/** l'ombre est cadrée sur le sol et sur ce qui s'y dresse */
const HAUT = [0, 1.4];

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

export class Engine extends View {
  constructor(canvas, quality = 'haute') {
    super();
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
    this.q = QUALITY[quality];
    this.qName = quality;
    this.scale = 1;
    this.w = this.h = 0;
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.scene.add(this.sun, this.sun.target);
    this.ciel = new Ciel();
    this.scene.add(this.ciel.mesh);
    this.box = { w: 0, h: 0 }; // cadre d'ombre courant
    this.shadowMap();
    this.pm = new THREE.PMREMGenerator(r);
    this.envs = {};
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.qs = new THREE.Scene();
    this.qs.add(this.quad);
    this.qc = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const V2 = () => new THREE.Vector2();
    // sc : part utile de l'image (résolution interne réduite sans réallouer la cible) ; lm : dernier point lisible
    this.mDown = pass(
      `varying vec2 v; uniform sampler2D t; uniform vec2 px, lm; uniform float th, sc; vec3 s(vec2 o){ return min( texture2D( t, min( v * sc + o * px, lm ) ).rgb, vec3( 24. ) ); }
      void main(){ vec3 a = s(vec2(0.))*4. + s(vec2(-1.,-1.)) + s(vec2(1.,-1.)) + s(vec2(-1.,1.)) + s(vec2(1.,1.)); a /= 8.; if ( th > 0. ) { float l = max( a.r, max( a.g, a.b ) ); a *= smoothstep( th, th * 2.2, l ); } gl_FragColor = vec4( a, 1. ); }`,
      { t: { value: null }, px: { value: V2() }, lm: { value: V2() }, th: { value: 0 }, sc: { value: 1 } }
    );
    this.mUp = pass(
      `varying vec2 v; uniform sampler2D t, b; uniform vec2 px; uniform float k; void main(){ vec3 a = vec3( 0. ); a += texture2D( t, v + px * vec2( -1., 0. ) * 2. ).rgb + texture2D( t, v + px * vec2( 1., 0. ) * 2. ).rgb + texture2D( t, v + px * vec2( 0., 2. ) ).rgb + texture2D( t, v + px * vec2( 0., -2. ) ).rgb; a += 2. * ( texture2D( t, v + px * vec2( -1., 1. ) ).rgb + texture2D( t, v + px * vec2( 1., 1. ) ).rgb + texture2D( t, v + px * vec2( 1., -1. ) ).rgb + texture2D( t, v + px * vec2( -1., -1. ) ).rgb ); gl_FragColor = vec4( texture2D( b, v ).rgb + a / 12. * k, 1. ); }`,
      { t: { value: null }, b: { value: null }, px: { value: V2() }, k: { value: 1 } }
    );
    this.mOut = pass(
      `varying vec2 v; uniform sampler2D t, b; uniform float bl, ex, sat, con, doc, vig, time, flash, dmg, pause, moon, sc, sharp; uniform vec3 tint; uniform vec2 asp, px, lm;
      // courbe à trois segments (pied, partie droite, épaule) : les couleurs moyennes gardent leur éclat, les blancs s'arrondissent sans brûler
      vec3 film( vec3 x ) { vec3 w0 = 1. - smoothstep( 0., .20, x ), w2 = step( .50, x ), w1 = 1. - w0 - w2; return .20 * pow( max( x, 0. ) / .20, vec3( 1.22 ) ) * w0 + x * w1 + ( 1. - .50 * exp( -( x - .50 ) / .50 ) ) * w2; }
      vec3 at( vec2 o ) { return texture2D( t, min( v * sc + o * px, lm ) ).rgb; }
      void main(){ vec3 c = at( vec2( 0. ) );
        // image agrandie : les contours perdus par la mise à l'échelle sont ravivés, bornés par leurs voisins (pas de liseré)
        if ( sharp > 0. ) { vec3 n = at( vec2( 0., 1. ) ), s = at( vec2( 0., -1. ) ), e = at( vec2( 1., 0. ) ), w = at( vec2( -1., 0. ) ), lo = min( c, min( min( n, s ), min( e, w ) ) ), hi = max( c, max( max( n, s ), max( e, w ) ) ); c = clamp( c + ( c * 4. - n - s - e - w ) * sharp, lo, hi ); }
        if ( bl > 0. ) c += texture2D( b, v ).rgb * bl; c *= ex * tint * ( 1. + flash ); vec2 q = ( v - .5 ) * asp; float vg = 1. - vig * smoothstep( .35, 1.15, length( q ) ); c *= vg; float pk = max( c.r, max( c.g, c.b ) ); vec3 hu = film( vec3( pk ) ) * c / max( pk, 1e-4 ); c = mix( film( c ), hu, .35 );   // un peu de teinte d'origine rendue aux tons vifs
        float l = dot( c, vec3( .2126, .7152, .0722 ) ), ch = max( c.r, max( c.g, c.b ) ) - min( c.r, min( c.g, c.b ) ); c = mix( vec3( l ), c, ( 1. + ( sat - 1. ) * ( 1.4 - ch ) ) * ( 1. - pause * .7 ) );
        // rendu reportage : verts, bleus et roses de carte postale calmés ; le feu, le sang et la terre gardent leur force
        if ( doc > 0. ) c = mix( c, vec3( l ), doc * smoothstep( .02, .26, max( c.g - c.r, c.b - c.g ) ) );
        if ( moon > 0. ) c = mix( c, vec3( .62 * c.r + .02 * l, .80 * c.g, .96 * c.b + .34 * c.g ), moon * ( 1. - smoothstep( .10, .45, c.r - c.b ) ) );   // de nuit, les couleurs froides virent au clair de lune, les feux restent chauds
        c = pow( max( c, 0. ), vec3( 1. / 2.2 ) ); c = mix( vec3( .5 ), c, con );
        // tons partagés du cinéma de guerre : ombres froides, lumières à peine dorées ; contraste resserré dans les tons moyens seulement
        l = dot( c, vec3( .2126, .7152, .0722 ) ); c = mix( c * vec3( .965, 1., 1.035 ), c * vec3( 1.015, 1.002, .97 ), smoothstep( .18, .78, l ) ); c += ( c - .46 ) * .10 * ( 1. - abs( 2. * clamp( l, 0., 1. ) - .92 ) );
        c = mix( c, vec3( .55, .03, .01 ), dmg * smoothstep( .45, 1.1, length( q ) ) * .7 ); c *= 1. - pause * .35;
        // grain de pellicule : plus présent dans les demi-teintes, presque nul dans les blancs
        float g = fract( sin( dot( floor( gl_FragCoord.xy ) + fract( time ) * 61., vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); c += ( g - .5 ) * mix( .034, .010, smoothstep( .15, .85, l ) ); gl_FragColor = vec4( c, 1. ); }`,
      {
        t: { value: null },
        b: { value: null },
        bl: { value: 0.5 },
        ex: { value: 1 },
        sat: { value: 1 },
        con: { value: 1 },
        doc: { value: 0 },
        vig: { value: 0.5 },
        time: { value: 0 },
        flash: { value: 0 },
        dmg: { value: 0 },
        pause: { value: 0 },
        moon: { value: 0 },
        sc: { value: 1 },
        sharp: { value: 0 },
        tint: { value: new THREE.Vector3(1, 1, 1) },
        asp: { value: V2() },
        px: { value: V2() },
        lm: { value: V2() }
      }
    );
    this.base = 16.7;
    this.idles = [];
    this.fluid();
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
    const fin = this.load && QUALITY[n].dpr < this.q.dpr ? this.d : 0;
    this.qName = n;
    this.q = QUALITY[n];
    this.shadowMap();
    this.D = 0; // recrée les cibles sans recadrer la caméra
    this.still = 0;
    this.fluid();
    this.resize();
    // palier abaissé parce que l'appareil peine : on garde la finesse du moment, sans repasser par une image trop lourde
    if (fin) {
      const i = LOAD.findIndex(l => l[0] * this.D <= fin * 1.03);
      this.lighten(i < 0 ? LOAD.length - 1 : i);
    }
  }
  /** carte d'ombre : seule sa profondeur sert ; l'image que three y joint tient sur un octet par point au lieu de quatre (12 Mo de moins en 2048) */
  shadowMap() {
    const s = this.sun.shadow,
      n = this.q.shadow;
    this.box.w = 0;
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
      e = (T.el * Math.PI) / 180;
    sky.dir.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
    sky.sun.copy(this.sun.color).multiplyScalar(T.si);
    sky.night = T.night || 0;
    sky.T = T;
    this.ciel.set(T, sky.dir, sky.sun);
    this.sun.shadow.intensity = T.night ? 0.8 : 0.92;
    this.box.w = 0;
    this.sunBox();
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
  /** étalonnage : « reportage » (rendu normal, un peu plus sobre et contrasté, façon film de guerre) ou « vive » (vivid = true, couleurs pleines) */
  setLook(vivid) {
    this.vivid = vivid === true;
    const [s, c] = this.grade || [1, 1],
      u = this.mOut.uniforms;
    u.sat.value = this.vivid ? s : s * 0.89;
    u.con.value = this.vivid ? c : c * 1.04;
    u.doc.value = this.vivid ? 0 : 0.36;
    this.dirty = true;
  }
  /**
   * Cadre d'ombre ajusté à ce que la caméra voit : la carte d'ombre entière sert à la zone affichée, donc des ombres nettes au ras du sol.
   * Taille par paliers et position calée sur les points de la carte : les bords des ombres ne grouillent pas quand la vue glisse.
   */
  sunBox() {
    const l = sky.dir,
      S = this.sun,
      s = S.shadow,
      B = this.box,
      c = this._free || this.cur,
      far = Math.cos(this.pose(c, this.Q).p) * c.dist + Math.min(16, 8 + c.dist * 0.9), // au-delà, la brume l'emporte
      n = Math.hypot(l.x, l.z) || 1e-4,
      // repère de la lumière : s à l'horizontale, u vers le haut de la carte d'ombre
      sx = l.z / n,
      sz = -l.x / n,
      ux = l.y * sz, // u = l × s
      uy = l.z * sx - l.x * sz,
      uz = -l.y * sx;
    let s0 = 1e9,
      s1 = -1e9,
      t0 = 1e9,
      t1 = -1e9;
    for (let i = 0; i < 6; i++) {
      const o = this.aim((i % 3) * 0.5 * this.w, i < 3 ? 0 : this.h, c),
        v = this.v,
        h = Math.hypot(v.x, v.z) || 1e-4;
      for (const y of HAUT) {
        let k = v.y < -1e-3 ? (y - o.y) / v.y : 1e9;
        if (k < 0) k = 0;
        k = Math.min(k, far / h);
        const x = o.x + v.x * k,
          z = o.z + v.z * k,
          a = x * sx + z * sz,
          b = x * ux + y * uy + z * uz;
        s0 = Math.min(s0, a);
        s1 = Math.max(s1, a);
        t0 = Math.min(t0, b);
        t1 = Math.max(t1, b);
      }
    }
    const m = 0.35,
      w = this.fitSize(B.w, s1 - s0 + m),
      h = this.fitSize(B.h, t1 - t0 + m),
      N = this.q.shadow,
      pw = w / N,
      ph = h / N,
      cs = Math.round((s0 + s1) / 2 / pw) * pw,
      ct = Math.round((t0 + t1) / 2 / ph) * ph;
    // centre du cadre ramené sur le plan qui passe par l'origine et regarde le soleil
    const x = sx * cs + ux * ct,
      y = uy * ct,
      z = sz * cs + uz * ct,
      k = y / l.y; // glissé le long du rayon jusqu'au sol
    S.target.position.set(x - l.x * k, 0, z - l.z * k);
    S.position.copy(S.target.position).addScaledVector(l, 34);
    S.target.updateMatrixWorld();
    if (w !== B.w || h !== B.h) {
      B.w = w;
      B.h = h;
      const q = s.camera,
        p = Math.max(pw, ph);
      q.left = -w / 2;
      q.right = w / 2;
      q.top = h / 2;
      q.bottom = -h / 2;
      q.near = 2;
      q.far = 72;
      q.updateProjectionMatrix();
      s.normalBias = Math.min(0.04, 0.006 + p * 2.3);
      s.bias = -(0.006 + p * 2.2) / 70;
      s.radius = Math.min(2.2, Math.max(1.5, 0.014 / p));
    }
  }
  /** taille de cadre par paliers de 12 %, sans va-et-vient entre deux paliers */
  fitSize(old, need) {
    if (old >= need && old < need * 1.3) return old;
    return Math.pow(1.12, Math.ceil(Math.log(Math.max(2, need)) / Math.log(1.12)));
  }
  resize() {
    const W = this.canvas.clientWidth || innerWidth,
      H = this.canvas.clientHeight || innerHeight,
      q = this.q,
      D = Math.min(devicePixelRatio || 1, q.dpr, Math.sqrt(q.px / Math.max(1, W * H)));
    if (W === this.w && H === this.h && D === this.D) return;
    const re = W !== this.w || H !== this.h;
    this.w = W;
    this.h = H;
    this.D = D;
    this.dirty = true;
    this.r.setPixelRatio(D);
    this.r.setSize(W, H, false);
    const w = (this.rw = Math.max(2, Math.floor(W * D))),
      h = (this.rh = Math.max(2, Math.floor(H * D))),
      o = { type: THREE.HalfFloatType, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, depthBuffer: false };
    this.rt && this.rt.dispose();
    this.rt = new THREE.WebGLRenderTarget(w, h, {
      ...o,
      depthBuffer: true,
      resolveDepthBuffer: false,
      samples: (devicePixelRatio || 1) > 1 ? q.msaa : Math.min(q.msaa, q.sh > 1 ? 0 : 4)
    });
    this.rt.scissorTest = true;
    (this.mips || []).forEach(m => m.forEach(x => x.dispose()));
    this.mips = [];
    for (let i = 1; i <= q.bloom; i++) {
      const a = Math.max(2, w >> i),
        b = Math.max(2, h >> i);
      this.mips.push([new THREE.WebGLRenderTarget(a, b, o), new THREE.WebGLRenderTarget(a, b, o)]);
    }
    this.mOut.uniforms.asp.value.set(Math.min(1.2, Math.max(0.75, W / H)), 1);
    this.setScale(this.scale);
    if (re) this.fit();
  }
  /** résolution interne : on dessine dans un coin de la cible et la dernière passe agrandit. Rien n'est réalloué, l'image ne tressaute pas */
  setScale(s) {
    const a = Math.max(2, Math.round(this.rw * s)),
      b = Math.max(2, Math.round(this.rh * s)),
      u = this.mOut.uniforms,
      d = this.mDown.uniforms;
    this.scale = s;
    this.d = this.D * s; // points de rendu par point d'écran
    this.rt.viewport.set(0, 0, a, b);
    this.rt.scissor.set(0, 0, a, b);
    this.sx = a / this.rw;
    this.sy = b / this.rh;
    u.sc.value = this.sx;
    u.px.value.set(1 / this.rw, 1 / this.rh);
    u.lm.value.set((a - 0.5) / this.rw, (b - 0.5) / this.rh);
    u.sharp.value = s > 0.97 ? 0 : Math.min(0.24, (1 - s) * 0.7);
    d.lm.value.copy(u.lm.value);
    this.dirty = true;
  }
  update(dt) {
    sky.time.value += dt;
    this.move(dt);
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
    this.ciel.frame(this.cam, sky.time.value);
    // décor qui masque le point regardé : il s'efface tout à fait ; la caméra de combat, elle,
    // choisit des vues dégagées et n'efface rien
    if (this._free && this._free.clear) mood.uSee.value.w = 0;
    // image très chargée (plus de 600 000 triangles avec les ombres) : les ombres passent à une image sur deux, sans que cela se voie
    if (this.cast) this.busy = r.info.render.triangles > (this.busy ? 52e4 : 6e5) ? 1 : 0;
    r.info.reset();
    this.cast = r.shadowMap.needsUpdate = this.still++ % (this.q.sh + LOAD[this.load][1] + (this.busy || 0)) === 0;
    if (this.cast) this.sunBox();
    this.dirty = false;
    r.setRenderTarget(this.rt);
    // pas d'effacement ici : render() le fait après la carte d'ombre ; effacée avant, la cible 4x serait écrite en mémoire puis effacée de nouveau
    r.render(this.scene, this.cam);
    const M = this.mips,
      o = this.mOut.uniforms,
      bl = o.bl.value;
    if (M.length) {
      let src = this.rt;
      for (let i = 0; i < M.length; i++) {
        const u = this.mDown.uniforms;
        u.t.value = src.texture;
        u.px.value.set(1 / src.width, 1 / src.height);
        u.th.value = i ? 0 : this.th;
        u.sc.value = i ? 1 : this.sx;
        if (i) u.lm.value.set(1, 1);
        else u.lm.value.copy(o.lm.value);
        this._blit(this.mDown, M[i][0]);
        src = M[i][0];
      }
      let up = M[M.length - 1][0];
      for (let i = M.length - 2; i >= 0; i--) {
        const u = this.mUp.uniforms;
        u.t.value = up.texture;
        u.b.value = M[i][0].texture;
        u.px.value.set(1 / up.width, 1 / up.height);
        this._blit(this.mUp, M[i][1]);
        up = M[i][1];
      }
      o.b.value = up.texture;
      o.bl.value = (bl / M.length) * 1.6;
    } else {
      o.b.value = null;
      o.bl.value = 0;
    }
    o.t.value = this.rt.texture;
    this._blit(this.mOut, null);
    o.bl.value = bl;
  }

  // ---------------------------------------------------------- fluidité
  /** repart de la pleine qualité du palier */
  fluid() {
    this.load = 0; // cran d'allègement en cours (voir LOAD)
    this.nf = this.late = this.rush = 0; // images comptées, images en retard, retards d'affilée (à une image près)
    this.sum = 0;
    this.calm = 0; // secondes de fluidité continue
    this.cpu = 0; // temps JavaScript par image (ms), lissé
    this.stuck = 0; // secondes passées au dernier cran sans y arriver
    this.bar = 0; // cran sous lequel on ne remonte plus, et jusqu'à quand
    this.barT = this.upT = this.clock = 0;
    this.fail = 0; // hausses qui ont échoué
    this.dropT = -1e9; // dernière baisse
    this.fall = 0; // baisses d'affilée
    this.m0 = 0;
    this.skip = 20; // premières images d'une carte : elles ne disent rien
    if (this.rt) this.setScale(1);
  }
  /** part de fx.k gardée par l'allègement en cours */
  get fxK() {
    return LOAD[this.load][2];
  }
  /**
   * Charge adaptative : ms = temps de cette image, js = temps passé en JavaScript. Une fenêtre de 40 images décide ; dix images presque toutes en
   * retard décident sans attendre, pour que la bataille retrouve sa fluidité en moins de deux secondes. Cinq secondes sans un retard, un cran
   * de mieux. `base` est la cadence naturelle de l'écran : en économie d'énergie Safari plafonne à 30 images par seconde, et dessiner moins
   * n'y changerait rien.
   */
  adapt(ms, js = 0) {
    this.clock += ms;
    this.cpu += (js - this.cpu) * 0.1;
    if (this.skip > 0) return void this.skip--;
    this.nf++;
    this.sum += ms;
    const base = Math.max(16.7, this.base);
    if (ms > base * 1.45) {
      this.late++;
      this.rush++;
    } else this.rush = Math.max(0, this.rush - 3);
    if (this.nf < 40 && (this.rush < VITE * 0.8 || this.nf < VITE)) return;
    const p = this.late / this.nf,
      m = this.sum / this.nf,
      s = this.sum / 1000,
      T = LOAD.length - 1;
    this.nf = this.late = this.sum = this.rush = 0;
    if (p > 0.12) {
      this.calm = 0;
      // une hausse suivie d'un ralentissement : ce cran est trop lourd, on n'y revient pas de sitôt
      if (this.upT && this.clock - this.upT < 9000) {
        this.bar = this.load + 1;
        this.barT = this.clock + RECUL * 2 ** Math.min(3, this.fail++);
      }
      this.upT = 0;
      if (!this.m0) this.m0 = m;
      if (this.load >= T) {
        this.stuck += s;
        if (m > this.m0 * 0.93 && this.cpu < m * 0.4 && this.stuck > 1.5) {
          // tout est allégé et rien n'a bougé : la cadence est imposée par le système, retour à la pleine qualité
          this.base = Math.min(50, m);
          this.m0 = this.stuck = 0;
          this.lighten(0);
        }
        return;
      }
      this.fall = this.clock - this.dropT < 2500 ? this.fall + 1 : 0;
      this.dropT = this.clock;
      let n = this.load + (p > 0.7 ? (this.fall === 1 ? 2 : 3) : p > 0.4 ? 2 : 1);
      if (this.cpu > this.base * 0.72)
        n = Math.max(n, FX0); // le processeur est en cause : la résolution n'y fera rien, on passe directement aux effets
      else if (p > 0.7 && m > base * 2.4) {
        // très en retard : cran déduit du temps mesuré (il suit la surface dessinée ; l'écran arrondit à l'image suivante, d'où le demi-pas)
        const k = LOAD[this.load][0] * Math.sqrt(base / (m - base / 2));
        while (n < T && LOAD[n][0] > k) n++;
      }
      this.skip = 2; // images déjà parties avec l'ancien réglage
      this.lighten(Math.min(T, n));
    } else {
      this.stuck = 0;
      if (m < this.base * 0.75) this.base = Math.max(8, m); // plus rapide que la cadence crue imposée : elle ne l'est pas, ou ne l'est plus
      this.calm = p < 0.03 ? this.calm + s : 0;
      const lo = this.clock < this.barT ? this.bar : 0;
      if (this.calm > 5 && this.load > lo) {
        this.calm = 2;
        this.m0 = 0;
        this.upT = this.clock;
        this.lighten(this.load - 1);
      }
    }
  }
  /** passe au cran n de LOAD */
  lighten(n) {
    this.load = n;
    this.setScale(LOAD[n][0]);
  }
  /** cadence de l'écran quand rien n'est dessiné (menus, pause) */
  idle(ms) {
    const f = this.idles;
    f.push(ms);
    if (f.length < 30) return;
    f.sort((a, b) => a - b);
    this.base = Math.max(8, Math.min(50, f[15]));
    f.length = 0;
  }
}
