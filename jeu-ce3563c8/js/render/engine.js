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
 * Paliers : dpr = finesse interne (points par point d'écran), px = plafond de points de l'image, sh = une ombre toutes les sh images (à 60 par
 * seconde). La finesse, la cadence des ombres et les fumées baissent encore d'elles-mêmes si l'appareil peine (voir LOAD).
 */
export const QUALITY = {
  basse: { dpr: 1.35, px: 0.75e6, msaa: 2, shadow: 1024, sh: 2, bloom: 3, grass: 0.25, scenery: 0.55, fx: 0.5 },
  moyenne: { dpr: 1.75, px: 1.3e6, msaa: 2, shadow: 1536, sh: 2, bloom: 3, grass: 0.6, scenery: 0.8, fx: 0.8 },
  haute: { dpr: 2, px: 1.65e6, msaa: 4, shadow: 2048, sh: 2, bloom: 4, grass: 1, scenery: 1, fx: 1 }
};
/**
 * Allègement progressif : [finesse, ombres, part des fumées et du feu, part des troupes, halo (images entre deux mises à jour), images par seconde].
 * Ombres : 0, cadence du palier, et à chaque image dans une vue rapprochée ; n, une image sur n + 1 au mieux. D'abord ce qui ne se voit pas :
 * ombres, halo, fumées. Puis une baisse modérée de la finesse (elle change sans rien réallouer, donc sans à-coup), jamais sous NET. Si cela ne
 * suffit pas, 30 images par seconde régulières et une image de nouveau nette, plutôt qu'une bouillie de points. Le détail des soldats, les corps
 * et le sang ne cèdent qu'aux deux derniers crans.
 */
export const LOAD = [
  [1, 0, 1, 1, 1, 60],
  [1, 1, 0.85, 1, 2, 60],
  [1, 1, 0.7, 1, 2, 60],
  [0.92, 1, 0.65, 1, 2, 60],
  [0.85, 1, 0.6, 1, 2, 60],
  [0.78, 2, 0.55, 1, 2, 60],
  [0.71, 2, 0.5, 1, 2, 60],
  [0.9, 0, 0.7, 1, 1, 30],
  [0.8, 1, 0.55, 1, 2, 30],
  [0.7, 3, 0.45, 0.8, 2, 30],
  [0.63, 3, 0.35, 0.6, 2, 30]
];
/** plancher de finesse : en dessous, l'image se voit à l'oeil nu comme une bouillie de points (points de rendu par point d'écran) */
export const NET = 1.25;
const LENT = LOAD.findIndex(l => l[5] === 30), // premier cran à 30 images par seconde
  REPRISE = 4, // de 30 à 60 images par seconde, on revient par ce cran : l'image reste nette (puis par LENT - 1 si c'est encore trop)
  ESSAI = 6, // rafraîchissements laissés sans dessin pour connaître la cadence de l'écran
  VITE = 10, // images d'une fenêtre courte : si presque toutes sont en retard, on n'attend pas la fin des quarante
  CALME = 9, // secondes sans un retard avant d'essayer un cran plus fin
  CHAUD = 240, // au-delà de quatre minutes de jeu, un appareil qui ralentit a chauffé : le cran trouvé est gardé
  RECUL = 120000; // un cran qui vient d'échouer est mis de côté deux minutes, puis deux fois plus à chaque nouvel échec (ms)
/** part des troupes gardée (0,6 à 1) : distance du maillage détaillé des hommes et des tours, corps au sol ; partagée avec units, crew, rigs et gore */
export const soin = { k: 1 };
/** l'ombre est cadrée sur le sol et sur ce qui s'y dresse */
const HAUT = [0, 1.4];

/** rappels exécutés avant chaque rendu avec le moteur en argument (tri des décors visibles, dérive des nuages) */
export const before = new Set();
/**
 * Textures réécrites en cours de partie (pièces des tours) : envoyées toutes ensemble avant la première passe de l'image. Un envoi au milieu d'une
 * passe obligerait la puce de l'iPhone à recopier toute la cible en mémoire puis à la relire.
 */
export const vives = new Set();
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

/**
 * La puce sait-elle dessiner, superposer et lisser une image en R11F_G11F_B10F ? Ce format tient en 4 octets par échantillon au lieu de 8 : moitié
 * moins de mémoire à remplir à chaque image, c'est l'essentiel de ce qui fait chauffer un téléphone. Essai réel sur une cible de quatre points :
 * deux couches additionnées, lissage, relecture.
 */
function legere(r) {
  const gl = r.getContext();
  if (!r.extensions.has('EXT_color_buffer_float')) return false;
  const B = [],
    f = [gl.createFramebuffer(), gl.createFramebuffer()],
    t = gl.createTexture(),
    b = gl.createRenderbuffer(),
    p = gl.createProgram();
  let ok = false;
  try {
    for (const [k, s] of [
      [gl.VERTEX_SHADER, 'void main() { gl_Position = vec4( vec2( gl_VertexID & 1, gl_VertexID >> 1 ) * 4. - 1., 0., 1. ); }'],
      [gl.FRAGMENT_SHADER, 'precision highp float; out vec4 c; void main() { c = vec4( 3., .5, .25, .5 ); }']
    ]) {
      const q = gl.createShader(k);
      B.push(q);
      gl.shaderSource(q, '#version 300 es\n' + s);
      gl.compileShader(q);
      gl.attachShader(p, q);
    }
    gl.linkProgram(p);
    gl.bindRenderbuffer(gl.RENDERBUFFER, b);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, Math.min(4, r.capabilities.maxSamples), gl.R11F_G11F_B10F, 2, 2);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R11F_G11F_B10F, 2, 2);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f[1]);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f[0]);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, b);
    ok = ok && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE && gl.getProgramParameter(p, gl.LINK_STATUS);
    if (ok) {
      const v = new Float32Array(4);
      gl.viewport(0, 0, 2, 2);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(p);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // 1 -> 3,5 -> 4,75 ; 1 -> 1 -> 1 ; 1 -> 0,75 -> 0,625
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, f[1]);
      gl.blitFramebuffer(0, 0, 2, 2, 0, 0, 2, 2, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f[1]);
      while (gl.getError() && !gl.isContextLost());
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, v);
      // relecture refusée : rien à reprocher au dessin lui-même
      ok = gl.getError() !== gl.NO_ERROR || (Math.abs(v[0] - 4.75) < 0.1 && Math.abs(v[1] - 1) < 0.05 && Math.abs(v[2] - 0.625) < 0.05);
    }
  } catch (e) {
    ok = false;
  }
  for (const q of B) gl.deleteShader(q);
  gl.deleteProgram(p);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  for (const q of f) gl.deleteFramebuffer(q);
  gl.deleteRenderbuffer(b);
  gl.deleteTexture(t);
  while (gl.getError() && !gl.isContextLost());
  r.resetState();
  return ok;
}
/**
 * Ne pas ranger en mémoire ce que personne ne relira : la profondeur lissée de l'image (16 octets par point) une fois la scène dessinée, et l'image
 * vide de la carte d'ombre. three ne le fait que pour les casques ; sur l'iPhone, c'est autant d'écriture en moins à chaque image.
 * La copie lit ensuite la couleur par un tampon qui ne porte qu'elle : les WebKit récents remettent à zéro toute profondeur jetée encore attachée au
 * tampon lu, soit une passe de plus par image, l'inverse du but.
 */
function econome(r, ombre, cible) {
  const gl = r.getContext(),
    lier = gl.bindFramebuffer,
    copier = gl.blitFramebuffer,
    DEPTH = [gl.DEPTH_ATTACHMENT],
    COLOR = [gl.COLOR_ATTACHMENT0];
  let ici = null, // tampon de dessin lié
    lu = null, // tampon de lecture lié
    seul = null, // tampon de lecture qui ne porte que la couleur, et celle qu'il porte
    porte = null;
  gl.bindFramebuffer = (t, f) => {
    const m = ici && t !== gl.READ_FRAMEBUFFER && ici !== f && ombre();
    if (m && r.properties.has(m) && r.properties.get(m).__webglFramebuffer === ici) gl.invalidateFramebuffer(gl.FRAMEBUFFER, COLOR);
    if (t !== gl.READ_FRAMEBUFFER) ici = f;
    if (t !== gl.DRAW_FRAMEBUFFER) lu = f;
    lier.call(gl, t, f);
  };
  gl.blitFramebuffer = (...a) => {
    const c = cible(),
      p = c && r.properties.has(c) ? r.properties.get(c) : null,
      rb = p?.__webglColorRenderbuffer?.[0],
      f = p?.__webglMultisampledFramebuffer;
    if (a[8] & gl.DEPTH_BUFFER_BIT || !rb || lu !== f) return copier.apply(gl, a);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, DEPTH);
    if (!seul) seul = gl.createFramebuffer();
    lier.call(gl, gl.READ_FRAMEBUFFER, seul);
    if (porte !== rb) gl.framebufferRenderbuffer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, (porte = rb));
    copier.apply(gl, a);
    lier.call(gl, gl.READ_FRAMEBUFFER, f);
  };
}

export class Engine extends View {
  constructor(canvas, quality = 'haute') {
    super();
    this.canvas = canvas;
    // ni profondeur ni lissage sur la toile elle-même : tout se dessine dans la cible, la dernière passe ne fait que recopier
    const r = (this.r = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      depth: false,
      stencil: false,
      alpha: false,
      powerPreference: 'high-performance'
    }));
    this.fmt = legere(r) ? { format: THREE.RGBFormat, type: THREE.UnsignedInt101111Type } : { type: THREE.HalfFloatType };
    econome(
      r,
      () => this.sun?.shadow.map,
      () => this.rt
    );
    this.mesure = { ips: 0, ms: 0, js: 0, gpu: 0, finesse: 0, cran: 0, qualite: quality, tri: 0, appels: 0 };
    this.mes = { n: 0, s: 0, js: 0 }; // cumul de la demi-seconde en cours
    this.eco = false; // économie de batterie : 30 images par seconde
    this.demi = 1; // finesse réduite (écran titre)
    this.fixe = 0; // images entre deux ombres quand rien ne bouge (pause) ; 0 : cadence normale
    this.bouge = false;
    this.sonde = false; // mesurer le temps de la puce (affichage des performances)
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
      `varying vec2 v; uniform sampler2D t, b, b2; uniform float bl, ex, sat, con, doc, vig, time, flash, dmg, pause, moon, sc, sharp; uniform vec3 tint; uniform vec2 asp, px, lm;
      // courbe à trois segments (pied, partie droite, épaule) : les couleurs moyennes gardent leur éclat, les blancs s'arrondissent sans brûler
      vec3 film( vec3 x ) { vec3 w0 = 1. - smoothstep( 0., .20, x ), w2 = step( .50, x ), w1 = 1. - w0 - w2; return .20 * pow( max( x, 0. ) / .20, vec3( 1.22 ) ) * w0 + x * w1 + ( 1. - .50 * exp( -( x - .50 ) / .50 ) ) * w2; }
      vec3 at( vec2 o ) { return texture2D( t, min( v * sc + o * px, lm ) ).rgb; }
      void main(){ vec3 c = at( vec2( 0. ) );
        // image agrandie : les contours perdus par la mise à l'échelle sont ravivés, bornés par leurs voisins (pas de liseré)
        if ( sharp > 0. ) { vec3 n = at( vec2( 0., 1. ) ), s = at( vec2( 0., -1. ) ), e = at( vec2( 1., 0. ) ), w = at( vec2( -1., 0. ) ), lo = min( c, min( min( n, s ), min( e, w ) ) ), hi = max( c, max( max( n, s ), max( e, w ) ) ); c = clamp( c + ( c * 4. - n - s - e - w ) * sharp, lo, hi ); }
        if ( bl > 0. ) c += ( texture2D( b, v ).rgb + texture2D( b2, v ).rgb ) * bl; c *= ex * tint * ( 1. + flash ); vec2 q = ( v - .5 ) * asp; float vg = 1. - vig * smoothstep( .35, 1.15, length( q ) ); c *= vg; float pk = max( c.r, max( c.g, c.b ) ); vec3 hu = film( vec3( pk ) ) * c / max( pk, 1e-4 ); c = mix( film( c ), hu, .35 );   // un peu de teinte d'origine rendue aux tons vifs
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
        b2: { value: null },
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
    // dernier geste du joueur, où que ce soit sur l'écran : une longue pause sans y toucher arrête le dessin (voir Game.rythme)
    this.geste = 0;
    for (const n of ['pointerdown', 'pointermove', 'keydown'])
      addEventListener(n, () => (this.geste = performance.now()), { capture: true, passive: true });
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
    const fin = this.load && QUALITY[n].dpr < this.q.dpr ? this.load : 0;
    this.qName = this.mesure.qualite = n;
    this.q = QUALITY[n];
    this.shadowMap();
    this.D = 0; // recrée les cibles sans recadrer la caméra
    this.still = 0;
    this.fluid();
    this.resize();
    // palier abaissé parce que l'appareil peine : on reste au même cran, sans repasser par une image trop lourde
    if (fin) this.lighten(fin);
  }
  /**
   * Carte d'ombre : seule sa profondeur sert. 16 bits suffisent (la lumière couvre 70 cases, soit un millième de case par pas, six fois moins que le
   * décalage anti-taches) : deux fois moins de mémoire à écrire et à relire ; l'image que three y joint tient sur un octet et n'est jamais gardée.
   */
  shadowMap() {
    const s = this.sun.shadow,
      n = this.q.shadow;
    this.box.w = 0;
    s.mapSize.set(n, n);
    if (s.map && s.map.width === n) return;
    if (s.map) s.map.dispose();
    const d = new THREE.DepthTexture(n, n, THREE.UnsignedShortType);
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
    this.scene.fog = new THREE.FogExp2(T.fog, 0);
    this.brumeD = T.fogD * 0.55;
    this.brumer();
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
  /**
   * La brume donne la profondeur au ras du sol. Vue de haut, tout est à la même distance : elle n'y fait que blanchir les noirs et noyer les tours,
   * d'autant plus que la caméra monte. Sa densité baisse donc à mesure que la vue s'éloigne ; la caméra de combat la garde entière.
   */
  brumer() {
    if (this.scene.fog) this.scene.fog.density = this.brumeD * (this._free ? 1 : Math.min(1, Math.max(0.34, 11 / this.cur.dist)));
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
      o = { ...this.fmt, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, depthBuffer: false };
    this.rt && this.rt.dispose();
    this.rt = new THREE.WebGLRenderTarget(w, h, {
      ...o,
      depthBuffer: true,
      resolveDepthBuffer: false,
      samples: (devicePixelRatio || 1) > 1 ? q.msaa : Math.min(q.msaa, q.sh > 1 ? 0 : 4)
    });
    // halo : une descente (moitié, quart, huitième...) puis une remontée, sauf au premier étage et au dernier : la passe finale les ajoute elle-même
    (this.mips || []).forEach(m => m.forEach(x => x && x.dispose()));
    this.mips = [];
    for (let i = 1; i <= q.bloom; i++) {
      const a = Math.max(2, w >> i),
        b = Math.max(2, h >> i);
      this.mips.push([new THREE.WebGLRenderTarget(a, b, o), i > 1 && i < q.bloom ? new THREE.WebGLRenderTarget(a, b, o) : null]);
    }
    this.halo = 0;
    this.mOut.uniforms.asp.value.set(Math.min(1.2, Math.max(0.75, W / H)), 1);
    this.setScale();
    if (re) this.fit();
  }
  /** résolution interne : on dessine dans un coin de la cible et la dernière passe agrandit. Rien n'est réalloué, l'image ne tressaute pas */
  setScale(s = LOAD[this.load][0]) {
    s = Math.min(1, Math.max(s * this.demi, NET / this.D));
    soin.k = this.q.fx * LOAD[this.load][3];
    const a = Math.max(2, Math.round(this.rw * s)),
      b = Math.max(2, Math.round(this.rh * s)),
      u = this.mOut.uniforms,
      d = this.mDown.uniforms;
    this.scale = s;
    this.d = this.D * s; // points de rendu par point d'écran
    this.rt.viewport.set(0, 0, a, b);
    // pas de découpe : un effacement partiel n'est pas gratuit sur Metal (il relit l'ancienne image). La dernière passe et le halo ne lisent que [0, lm]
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
    // la vue a-t-elle bougé depuis l'image précédente ? (en pause, c'est elle qui décide de la cadence)
    const c = this.cam.position,
      l = this.ou || (this.ou = c.clone());
    this.bouge = l.distanceToSquared(c) > 1e-6;
    l.copy(c);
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
    for (const t of vives)
      if (t.version !== t.sent) {
        r.initTexture(t);
        t.sent = t.version;
      }
    this.brumer();
    this.ciel.frame(this.cam, sky.time.value);
    // décor qui masque le point regardé : il s'efface tout à fait ; la caméra de combat, elle,
    // choisit des vues dégagées et n'efface rien
    if (this._free && this._free.clear) mood.uSee.value.w = 0;
    r.info.reset();
    const L = LOAD[this.load];
    this.cast = r.shadowMap.needsUpdate = this.still++ % this.pasOmbre(L[1]) === 0;
    if (this.cast) this.sunBox();
    this.dirty = false;
    r.setRenderTarget(this.rt);
    // pas d'effacement ici : render() le fait après la carte d'ombre ; effacée avant, la cible 4x serait écrite en mémoire puis effacée de nouveau
    r.render(this.scene, this.cam);
    if (this.cast) this.tris = r.info.render.triangles; // triangles d'une image complète, ombres comprises
    const M = this.mips,
      N = M.length,
      o = this.mOut.uniforms,
      bl = o.bl.value;
    // le halo est si flou qu'une image sur deux suffit quand il faut alléger ; il est refait à chaque changement de plan
    if (this.halo++ % L[4] === 0 || this.plan()) {
      let src = this.rt;
      const d = this.mDown.uniforms,
        u = this.mUp.uniforms;
      for (let i = 0; i < N; i++) {
        d.t.value = src.texture;
        d.px.value.set(1 / src.width, 1 / src.height);
        d.th.value = i ? 0 : this.th;
        d.sc.value = i ? 1 : this.sx;
        if (i) d.lm.value.set(1, 1);
        else d.lm.value.copy(o.lm.value);
        this._blit(this.mDown, M[i][0]);
        src = M[i][0];
      }
      let up = M[N - 1][0];
      for (let i = N - 2; i > 0; i--) {
        u.t.value = up.texture;
        u.b.value = M[i][0].texture;
        u.px.value.set(1 / up.width, 1 / up.height);
        this._blit(this.mUp, M[i][1]);
        up = M[i][1];
      }
      o.b.value = M[0][0].texture;
      o.b2.value = up.texture;
    }
    o.bl.value = (bl / N) * 1.6;
    o.t.value = this.rt.texture;
    this._blit(this.mOut, null);
    o.bl.value = bl;
    if (this.sonde) this.sonder();
  }
  /**
   * Images entre deux ombres, n = réglage du cran. En vue d'ensemble, une ombre en retard d'une image tombe à un point de sa place : personne ne le
   * voit. De près, un homme qui court avance de quatre points par image : son ombre le suit à chaque image, tant que l'appareil le permet.
   */
  pasOmbre(n) {
    const pres = (this._free || this.cur).dist < (this.fitDist || 0) * 0.7,
      k = this.fixe || (n ? Math.max(this.q.sh, n + 1) : this.q.sh - pres);
    return Math.max(1, Math.round(k / (this.der > 25 ? 2 : 1))); // à 30 images par seconde, il en passe deux fois moins entre deux ombres
  }
  /** la caméra a-t-elle changé de plan depuis l'image précédente ? */
  plan() {
    const p = this.cam.position,
      l = this.vu || (this.vu = p.clone()),
      d = l.distanceToSquared(p);
    l.copy(p);
    return d > 2;
  }

  // ---------------------------------------------------------- mesures
  /** à appeler après chaque image dessinée : ms = temps depuis la précédente, js = temps processeur de celle-ci ; rafraîchit `mesure` deux fois par seconde */
  mesurer(ms, js) {
    const c = this.mes,
      m = this.mesure;
    this.der = ms;
    c.n++;
    c.s += ms;
    c.js += js;
    if (c.s < 500) return;
    m.ips = Math.round((c.n * 1000) / c.s);
    m.ms = Math.round((c.s / c.n) * 10) / 10;
    m.js = Math.round((c.js / c.n) * 10) / 10;
    m.finesse = Math.round(this.d * 100) / 100;
    m.cran = this.load;
    m.tri = this.r.info.render.triangles;
    m.appels = this.r.info.render.calls;
    c.n = c.s = c.js = 0;
  }
  /**
   * Temps approximatif de la puce pour une image : une balise est déposée derrière les ordres de dessin, puis relevée jusqu'à ce qu'elle soit
   * passée. Deux fois par seconde au plus, et seulement quand le joueur affiche les performances : relever la balise coûte un peu.
   */
  sonder() {
    const t0 = performance.now();
    if (this.balise || t0 - (this.sondeT || 0) < 500) return;
    this.sondeT = t0;
    const gl = this.r.getContext(),
      b = (this.balise = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0));
    if (!b) return;
    gl.flush();
    const lire = () => {
      const s = gl.clientWaitSync(b, 0, 0),
        t = performance.now() - t0;
      if (s === gl.TIMEOUT_EXPIRED && t < 200) return void setTimeout(lire, 1);
      gl.deleteSync(b);
      this.balise = null;
      if (s === gl.TIMEOUT_EXPIRED || s === gl.WAIT_FAILED) return;
      this.mesure.gpu = Math.round((this.mesure.gpu ? this.mesure.gpu * 0.6 + t * 0.4 : t) * 10) / 10;
    };
    setTimeout(lire, 1);
  }

  // ---------------------------------------------------------- fluidité
  /** repart de la pleine qualité du palier ; un appareil qui a chauffé reste au cran qu'il tenait */
  fluid() {
    const t = this.clock || 0,
      froid = !(t < this.barT && this.tiede);
    this.nf = this.late = this.rush = 0; // images comptées, images en retard, retards d'affilée (à une image près)
    this.sum = 0;
    this.trou = 0; // images d'affilée au-delà de 200 ms
    this.calm = 0; // secondes de fluidité continue
    this.traine = this.tl = 0; // secondes passées avec quelques retards à chaque fenêtre, et leur part
    this.tr = this.tv = 0; // cette part la première fois, et les baisses qui n'y ont rien changé
    this.cpu = 0; // temps JavaScript par image (ms), lissé
    this.clock = t; // temps de jeu depuis l'ouverture (ms)
    this.upT = 0; // dernière hausse, et le cran qu'elle a quitté
    this.du = 0;
    this.dropT = -1e9; // dernière baisse
    this.fall = 0; // baisses d'affilée
    this.stuck = 0; // secondes passées au dernier cran sans y arriver (voir Game.pace)
    this.essai = 0; // rafraîchissements encore laissés sans dessin (voir tester)
    this.sur = t ? this.sur : 0; // la cadence de l'écran est connue jusqu'à cet instant
    this.skip = 20; // premières images d'une carte : elles ne disent rien
    if (froid) {
      this.bar = this.barT = 0; // cran sous lequel on ne remonte plus, et jusqu'à quand
      this.fail = 0; // hausses qui ont échoué
      this.tiede = false; // l'appareil a ralenti après plusieurs minutes de jeu
    }
    this.load = froid ? 0 : Math.min(this.bar, LOAD.length - 1); // cran d'allègement en cours (voir LOAD)
    if (this.rt) this.setScale();
  }
  /** part des fumées et du feu gardée par l'allègement en cours */
  get fxK() {
    return LOAD[this.load][2];
  }
  /** 30 images par seconde : demandées par le joueur, ou par l'allègement */
  get lent() {
    return this.eco || LOAD[this.load][5] === 30;
  }
  /** temps visé entre deux images dessinées (ms) */
  get pas() {
    return this.lent ? 33.4 : 16.7;
  }
  /**
   * Charge adaptative : ms = temps de cette image, js = temps passé en JavaScript. Une fenêtre de 40 images décide ; dix images presque toutes en
   * retard décident sans attendre, pour que la bataille retrouve sa fluidité en moins de deux secondes. Neuf secondes sans un retard, un cran de
   * mieux. `base` est la cadence naturelle de l'écran : en économie d'énergie Safari plafonne à 30 images par seconde, et dessiner moins n'y
   * changerait rien (voir tester). Après quelques minutes de jeu, un ralentissement veut dire que l'appareil a chauffé : on descend d'un cran de plus que
   * nécessaire et on y reste, au lieu de courir après 60 images par seconde tout juste.
   */
  adapt(ms, js = 0) {
    // un trou isolé (retour dans l'application, chargement) ne dit rien ; trois de suite, l'appareil est vraiment à la peine
    if (ms < 100) this.trou = 0;
    else if (ms > 200 && ++this.trou < 3) return;
    this.clock += ms;
    this.cpu += (js - this.cpu) * 0.1;
    if (this.skip > 0) return void this.skip--;
    this.nf++;
    this.sum += ms;
    const base = Math.max(this.pas, this.base);
    if (ms > base * 1.45) {
      this.late++;
      this.rush++;
    } else this.rush = Math.max(0, this.rush - 3);
    if (this.nf < 40 && (this.rush < VITE * 0.8 || this.nf < VITE)) return;
    const p = this.late / this.nf,
      m = this.sum / this.nf,
      s = this.sum / 1000,
      T = LOAD.length - 1,
      F = this.eco ? LENT - 1 : T; // en économie de batterie, les crans à 30 images par seconde n'apporteraient rien de plus
    this.nf = this.late = this.sum = this.rush = 0;
    // une image en retard sur dix, sans fin, se voit autant qu'un franc ralentissement : quatre secondes suffisent pour trancher
    if (p > 0.04) {
      this.traine += s;
      this.tl += p * s;
    } else {
      this.traine = Math.max(0, this.traine - s);
      if (!this.traine) this.tl = 0;
    }
    let use = this.traine > 4;
    if (use) {
      // alléger n'y a rien changé : ces à-coups ne viennent pas de la puce, inutile de lui sacrifier l'image
      const r = this.tl / this.traine;
      if (this.tr && r > this.tr * 0.8) use = ++this.tv < 2;
      else this.tr = this.tr || r;
      this.traine = this.tl = 0;
    }
    if (p > 0.12 || use) {
      this.calm = 0;
      // une hausse suivie d'un ralentissement : ce cran est trop lourd, on reprend le précédent et on n'en bouge pas de sitôt
      if (this.upT && this.clock - this.upT < 9000) {
        this.skip = 2;
        if (this.du === LENT && this.load < LENT - 1) return this.lighten(LENT - 1); // retour à 60 images par seconde : une seconde chance, plus légère
        this.upT = 0;
        this.bar = Math.max(this.du, this.load);
        this.barT = Math.max(this.barT, this.clock + RECUL * 2 ** Math.min(3, this.fail++));
        return this.lighten(this.bar);
      }
      this.upT = 0;
      if (this.load >= F) return void (this.stuck += s);
      this.stuck = 0;
      this.fall = this.clock - this.dropT < 2500 ? this.fall + 1 : 0;
      this.dropT = this.clock;
      let n = this.load + (p > 0.7 ? (this.fall === 1 ? 2 : 3) : p > 0.4 ? 2 : 1);
      if (this.cpu > this.pas * 0.72)
        n = Math.max(n, Math.min(F, LENT)); // le processeur est en cause : la finesse n'y fera rien, il lui faut deux fois plus de temps par image
      else if (p > 0.7 && m > base * 2.4) {
        // très en retard : cran déduit du temps mesuré (il suit la surface dessinée ; l'écran arrondit à l'image suivante, d'où le demi-pas)
        const c = m - base / 2,
          f = LOAD[this.load][0] ** 2;
        while (n < F && (LOAD[n][0] ** 2 / f) * c > (LOAD[n][5] === 30 ? 33.4 : base)) n++;
      }
      if (n >= LENT && this.load < LENT && !(this.clock < this.sur)) this.essai = ESSAI;
      // appareil chaud : un cran de marge, et on n'y revient pas avant cinq minutes
      if (this.clock > CHAUD * 1000) {
        if (n !== LENT - 1) n++;
        this.tiede = true;
        this.bar = Math.max(this.clock < this.barT ? this.bar : 0, Math.min(F, n));
        this.barT = Math.max(this.barT, this.clock + 300000);
      }
      this.skip = 2; // images déjà parties avec l'ancien réglage
      this.lighten(Math.min(F, n));
    } else {
      this.stuck = 0;
      if (m < this.base * 0.75) this.base = Math.max(8, m); // plus rapide que la cadence crue imposée : elle ne l'est pas, ou ne l'est plus
      this.calm = p < 0.03 ? this.calm + s : 0;
      if (this.calm > 4) this.tr = this.tv = 0;
      const lo = this.clock < this.barT ? this.bar : 0;
      // de 30 à 60 images par seconde, il faut être sûr de soi : deux fois plus de calme
      if (this.calm > (this.load === LENT ? CALME * 2 : CALME) && this.load > lo) {
        this.calm = CALME / 2;
        this.upT = this.clock;
        this.du = this.load;
        this.lighten(Math.max(lo, this.load === LENT ? REPRISE : this.load - 1));
      }
    }
  }
  /**
   * Avant de se contenter de 30 images par seconde : est-ce le téléphone qui les impose (mode économie d'énergie) ? Alors alléger ne sert à rien
   * et l'image garde toute sa finesse. Quelques rafraîchissements sans rien dessiner le disent ; ms = temps depuis le précédent.
   */
  tester(ms) {
    if (this.essai-- > ESSAI - 2) return void (this.tic = 99); // la puce finit encore les images précédentes
    this.tic = Math.min(this.tic, ms);
    if (this.essai) return;
    this.sur = this.clock + RECUL;
    this.base = this.tic > 25 ? Math.min(50, this.tic) : Math.min(16.7, this.base);
    this.skip = 2;
    if (this.tic > 25) this.lighten(0);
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
