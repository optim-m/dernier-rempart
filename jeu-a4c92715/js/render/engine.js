// Rendu : cible HDR multi-échantillonnée, bloom, étalonnage, ombres cadrées sur ce qu'on voit, charge adaptée à l'appareil. Caméra : voir camera.js.
import { bin } from '../bin.js';
import * as THREE from '../../vendor/three.min.js';
import { fill } from './pbr.js';
import { View } from './camera.js';
import { Ciel } from './ciel.js';
import { mood } from './lod.js';
import { LOAD, Regulateur } from './regulateur.js';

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
 * Paliers : dpr = finesse interne (points de rendu par point d'écran), net = plancher de cette finesse quand l'image s'allège, px = plafond de points de
 * l'image, sh = une ombre toutes les sh images au mieux, bloom = étages du halo. Le reste s'allège de lui-même si l'appareil peine (voir regulateur.js).
 */
export const QUALITY = {
  basse: { dpr: 1.35, net: 1.25, px: 0.75e6, msaa: 2, shadow: 1024, sh: 2, bloom: 2, grass: 0.25, scenery: 0.55, fx: 0.5 },
  moyenne: { dpr: 1.75, net: 1.75, px: 1.3e6, msaa: 2, shadow: 1280, sh: 1, bloom: 3, grass: 0.6, scenery: 0.8, fx: 0.8 },
  haute: { dpr: 2, net: 1.75, px: 1.65e6, msaa: 4, shadow: 1536, sh: 1, bloom: 3, grass: 1, scenery: 1, fx: 1 }
};
/** plancher de finesse de l'écran titre, derrière ses boutons */
const TITRE = 1.25;
/** part des troupes gardée (distance du maillage détaillé, corps au sol) : toujours entière, aucun allègement n'y touche */
export const soin = { k: 1 };
/** part du petit décor gardée par l'allègement en cours (1 à 0,4) : relue à chaque image par les décors, sans rien réallouer */
export const garde = { decor: 1 };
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
 * tampon lu, soit une passe de plus par image, l'inverse du but. L'image d'arrivée est effacée juste avant : sans cela, Metal relirait l'ancienne en
 * mémoire (6 Mo) alors que la copie la recouvre en entier ; l'effacement, lui, ne coûte rien.
 * Une fois la carte d'ombre finie, la puce la reçoit aussitôt (flush) : elle y travaille pendant que le reste de l'image se prépare. Sans cela, Safari
 * ne lui donne rien avant la fin de l'image entière.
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
    if (m && r.properties.has(m) && r.properties.get(m).__webglFramebuffer === ici) {
      gl.invalidateFramebuffer(gl.FRAMEBUFFER, COLOR);
      gl.flush();
    }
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
    r.state.buffers.color.setMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT);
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
    this.reg = new Regulateur();
    this.mesure = { ips: 0, ms: 0, js: 0, tard: 0, pire: 0, finesse: 0, cran: 0, qualite: quality, tri: 0, appels: 0 };
    this.mes = { n: 0, s: 0, js: 0, tard: 0, pire: 0 }; // cumul de la demi-seconde en cours
    this.demi = 1; // finesse réduite (écran titre)
    this.fixe = 0; // images entre deux ombres quand rien ne bouge (pause) ; 0 : cadence normale
    this.bouge = false;
    this.force = {}; // réglages imposés par la mesure du téléphone (ui/banc.js) : dpr, msaa, et ce qui n'est pas dessiné (ombres, halo)
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false; // cadence des ombres réglée par le cran (voir render)
    this.still = 0;
    r.toneMapping = THREE.NoToneMapping;
    r.info.autoReset = false;
    r.setClearColor(0x0c0f0e);
    this.scene = new THREE.Scene();
    this.q = QUALITY[quality];
    this.qName = quality;
    this.lisse = this.q.msaa; // échantillons du lissage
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
    // premier étage du halo, au quart de l'image : seize points en quatre lectures, chacune triée au seuil (un départ de feu d'un point ou deux garde son éclat)
    this.mPrem = pass(
      `varying vec2 v; uniform sampler2D t; uniform vec2 px, lm; uniform float th, sc; vec3 s(vec2 o){ vec3 a = min( texture2D( t, min( v * sc + o * px, lm ) ).rgb, vec3( 24. ) ); return a * smoothstep( th, th * 2.2, max( a.r, max( a.g, a.b ) ) ); }
      void main(){ gl_FragColor = vec4( ( s(vec2(-1.,-1.)) + s(vec2(1.,-1.)) + s(vec2(-1.,1.)) + s(vec2(1.,1.)) ) * .25, 1. ); }`,
      { t: { value: null }, px: { value: V2() }, lm: { value: V2() }, th: { value: 1 }, sc: { value: 1 } }
    );
    this.mDown = pass(
      `varying vec2 v; uniform sampler2D t; uniform vec2 px; vec3 s(vec2 o){ return texture2D( t, v + o * px ).rgb; }
      void main(){ gl_FragColor = vec4( ( s(vec2(0.))*4. + s(vec2(-1.,-1.)) + s(vec2(1.,-1.)) + s(vec2(-1.,1.)) + s(vec2(1.,1.)) ) / 8., 1. ); }`,
      { t: { value: null }, px: { value: V2() } }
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
  /**
   * enJeu : baisse décidée en pleine partie. Le lissage attend alors la carte suivante (voir lisser) : en changer ferait préparer à la puce toutes les
   * façons de dessiner une deuxième fois, en plein combat.
   */
  setQuality(n, enJeu = false) {
    // palier abaissé parce que l'appareil peine : le cran reste, sans repasser par une image trop lourde ; sinon tout repart de la pleine qualité
    if (QUALITY[n].dpr < this.q.dpr) this.reg.carte();
    else this.reg.oublie();
    this.qName = this.mesure.qualite = n;
    this.q = QUALITY[n];
    if (!enJeu) this.lisse = this.q.msaa;
    this.shadowMap();
    this.retaille();
  }
  /** ouverture d'une carte : lissage du palier en cours */
  lisser() {
    if (this.lisse === this.q.msaa) return;
    this.lisse = this.q.msaa;
    this.retaille();
  }
  /** refait les cibles à la taille voulue, sans recadrer la caméra */
  retaille() {
    this.D = 0;
    this.still = 0;
    this.resize();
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
      F = this.force,
      D = F.dpr || Math.min(devicePixelRatio || 1, q.dpr, Math.sqrt(q.px / Math.max(1, W * H)));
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
      samples: F.msaa ?? ((devicePixelRatio || 1) > 1 ? this.lisse : 0)
    });
    // halo : une descente (quart, huitième, seizième) puis une remontée, sauf au premier étage et au dernier : la passe finale les ajoute elle-même
    (this.mips || []).forEach(m => m.forEach(x => x && x.dispose()));
    this.mips = [];
    for (let i = 0; i < q.bloom; i++) {
      const a = Math.max(2, w >> (i + 2)),
        b = Math.max(2, h >> (i + 2));
      this.mips.push([new THREE.WebGLRenderTarget(a, b, o), i && i < q.bloom - 1 ? new THREE.WebGLRenderTarget(a, b, o) : null]);
    }
    this.neuf = true; // halo à refaire dès la prochaine image
    this.mOut.uniforms.asp.value.set(Math.min(1.2, Math.max(0.75, W / H)), 1);
    this.setScale();
    if (re) this.fit();
  }
  /** applique le cran en cours. Finesse : on dessine dans un coin de la cible et la dernière passe agrandit ; rien n'est réalloué, rien ne tressaute */
  setScale(s = LOAD[this.load][0]) {
    s = Math.min(1, Math.max(s * this.demi, (this.demi < 1 ? TITRE : this.q.net) / this.D));
    garde.decor = LOAD[this.load][4];
    const a = Math.max(2, Math.round(this.rw * s)),
      b = Math.max(2, Math.round(this.rh * s)),
      u = this.mOut.uniforms,
      d = this.mPrem.uniforms;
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
    d.sc.value = this.sx;
    d.px.value.copy(u.px.value);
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
    const i = this.still++,
      F = this.force;
    this.cast = r.shadowMap.needsUpdate = (this.fixe ? i % this.fixe === 0 : this.reg.ombres(i, this.q.sh)) && !F.ombres;
    if (this.cast) this.sunBox();
    this.dirty = false;
    r.setRenderTarget(this.rt);
    // pas d'effacement ici : render() le fait après la carte d'ombre ; effacée avant, la cible 4x serait écrite en mémoire puis effacée de nouveau
    r.render(this.scene, this.cam);
    if (this.cast) this.tris = r.info.render.triangles; // triangles d'une image complète, ombres comprises
    const o = this.mOut.uniforms,
      bl = o.bl.value;
    // le halo est refait aussi à chaque changement de plan
    if (this.plan() || this.neuf || this.reg.halo(i, this.q.sh)) this.eclats();
    o.bl.value = F.halo ? 0 : (bl / this.mips.length) * 1.6;
    o.t.value = this.rt.texture;
    this._blit(this.mOut, null);
    o.bl.value = bl;
    // la puce commence tout de suite, pendant que le jeu calcule la suite (voir Game.loop)
    r.getContext().flush();
  }
  /** halo des tirs et des feux : ce qui dépasse le seuil, de plus en plus flou */
  eclats() {
    if (this.force.halo) return;
    this.neuf = false;
    const M = this.mips,
      N = M.length,
      p = this.mPrem.uniforms,
      d = this.mDown.uniforms,
      u = this.mUp.uniforms,
      o = this.mOut.uniforms;
    p.t.value = this.rt.texture;
    p.th.value = this.th;
    this._blit(this.mPrem, M[0][0]);
    for (let i = 1; i < N; i++) {
      const s = M[i - 1][0];
      d.t.value = s.texture;
      d.px.value.set(1 / s.width, 1 / s.height);
      this._blit(this.mDown, M[i][0]);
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
  /** la caméra a-t-elle changé de plan depuis l'image précédente ? */
  plan() {
    const p = this.cam.position,
      l = this.vu || (this.vu = p.clone()),
      d = l.distanceToSquared(p);
    l.copy(p);
    return d > 2;
  }

  // ---------------------------------------------------------- mesures
  /**
   * À appeler après chaque image dessinée : ms = temps depuis la précédente, js = temps processeur de celle-ci, vise = durée voulue. Rafraîchit `mesure`
   * deux fois par seconde, et renvoie alors vrai.
   */
  mesurer(ms, js, vise = 16.7) {
    const c = this.mes,
      m = this.mesure;
    c.n++;
    c.s += ms;
    c.js += js;
    c.pire = Math.max(c.pire, ms);
    if (ms > vise * 1.25) c.tard++;
    if (c.s < 500) return false;
    m.ips = Math.round((c.n * 1000) / c.s);
    m.ms = Math.round((c.s / c.n) * 10) / 10;
    m.js = Math.round((c.js / c.n) * 10) / 10;
    m.tard = Math.round((c.tard * 100) / c.n);
    m.pire = Math.round(c.pire);
    m.finesse = Math.round(this.d * 100) / 100;
    m.cran = this.load;
    m.tri = this.r.info.render.triangles;
    m.appels = this.r.info.render.calls;
    c.n = c.s = c.js = c.tard = c.pire = 0;
    return true;
  }

  // ---------------------------------------------------------- fluidité (voir regulateur.js)
  /** cran d'allègement en cours */
  get load() {
    return this.reg.load;
  }
  /** part des fumées et du feu gardée par l'allègement en cours */
  get fxK() {
    return LOAD[this.load][2];
  }
  /** nouvelle carte */
  fluid() {
    this.reg.carte();
  }
  /** charge adaptative : ms = temps de cette image, vise = durée voulue */
  adapt(ms, vise) {
    if (this.reg.image(ms, vise)) this.setScale();
  }
}
