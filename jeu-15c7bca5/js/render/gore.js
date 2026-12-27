// Morts de l'infanterie : choix de la chute selon l'arme, sang, démembrement, brûlés, mourants qui rampent, corps et morceaux au sol.
// Les chutes sont des clips de pantin simulé (deathdata.js) ; un membre arraché est le même maillage dessiné avec ses seuls os.
import * as THREE from '../../vendor/three.min.js';
import { loadTex, fill } from './pbr.js';
import { waterDist } from '../sim/map.js';
import { DEATHS, DEATH_FPS } from './deathdata.js';
import { ALL, BIT, CLIPS, TONE } from './soldieranim.js';
import { soin } from './engine.js';

const V3 = THREE.Vector3,
  R = (a, b) => a + Math.random() * (b - a),
  P = p => Math.random() < p,
  pick = L => L[Math.floor(Math.random() * L.length)],
  clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)),
  smooth = x => ((x = clamp(x)), x * x * (3 - 2 * x)),
  wrap = a => ((((a + Math.PI) % 6.283185) + 6.283185) % 6.283185) - Math.PI;
const G = 3.3; // pesanteur à l'échelle des soldats (cases/s²)
const TONES = TONE * 3; // bits de la teinte de tenue
/** un corps cesse de brûler et de fumer (s) : deux secondes après la mort, la dernière bouffée comprise, plus rien ne monte de lui */
const BRULE = 1.4;
/**
 * Ce qui traîne ne dispute pas l'écran aux vivants. Le sang reste trois secondes d'un rouge franc, brunit, puis s'efface en TACHE secondes, plus tôt sur
 * la route qu'à côté. Corps et morceaux passent en retrait (au ton du sol) RETRAIT secondes après leur chute ; au bout de RESTE secondes, ils s'enfoncent.
 */
const TACHE = { route: [11, 16], champ: [22, 32] },
  RETRAIT = 2,
  RESTE = { corps: [6, 8.5], membre: [5, 8], debris: [4, 7] },
  ENFONCE = 1.6;
const v = new V3(),
  v2 = new V3(),
  v3 = new V3(),
  turn = new THREE.Euler(),
  M = new THREE.Matrix4(),
  M2 = new THREE.Matrix4(),
  q = new THREE.Quaternion(),
  q2 = new THREE.Quaternion(),
  s3 = new V3(),
  UP = new V3(0, 1, 0);

/** cases de la planche blood.webp */
const DROPS = 0,
  STRING = [1, 5],
  MIST = 2,
  JET = 3,
  DROP = 4,
  FLESH = [6, 7],
  SPLAT = [8, 9],
  LONG = 10,
  ROUND = 11,
  POOL = [12, 13],
  DOTS = 14,
  SMEAR = 15;

/** niveau affiché de l'eau et de la lave (terrain.js, makeWater) ; un corps flotte à peine : il coule dès qu'il a touché la surface */
const SURF = -0.1;
/** pont sous le point (x,z) : écart à son axe (rail.lat, en cases) et sens de sa largeur (rail.nx, rail.nz) ; faux ailleurs */
const rail = { lat: 0, nx: 0, nz: 0 };
function onBridge(map, x, z) {
  const L = map && map.bridges;
  if (!L) return false;
  for (let i = 0; i < L.length; i++) {
    const b = L[i],
      a = (b.rot * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a),
      dx = x - b.x,
      dz = z - b.z,
      lat = dx * c - dz * s;
    if (lat > 0.72 || lat < -0.72 || Math.abs(dx * s + dz * c) >= Math.max(2, b.len) / 2) continue;
    rail.lat = lat;
    rail.nx = c;
    rail.nz = -s;
    return true;
  }
  return false;
}

/** attributs d'instance réunis dans un seul tampon (4 nombres chacun) : un envoi par image au lieu d'un par attribut */
function lace(g, names, max) {
  const b = new THREE.InstancedInterleavedBuffer(new Float32Array(max * names.length * 4), names.length * 4, 1);
  b.setUsage(THREE.DynamicDrawUsage);
  names.forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(b, 4, i * 4)));
  return b;
}
/** envoie les n dernières places écrites d'un anneau de `size` places (de w nombres) qui commence à la place `base` ; i : places servies en tout */
function sendRing(b, w, base, size, i, n) {
  // aucune image dessinée depuis longtemps (page masquée) : les plages s'accumulent, tout part d'un coup
  if (b.updateRanges.length > 8) (b.clearUpdateRanges(), (n = size), (i = 0));
  if (n >= size) b.addUpdateRange(base * w, size * w);
  else {
    const e = i % size || size,
      a = e - n;
    if (a >= 0) b.addUpdateRange((base + a) * w, n * w);
    else {
      b.addUpdateRange(base * w, e * w);
      b.addUpdateRange((base + size + a) * w, -a * w);
    }
  }
  b.needsUpdate = true;
}

// ------------------------------------------------------------------ taches au sol
/** flaques et projections posées sur le relief, éclairées comme le sol ; tout le vieillissement se calcule dans le shader */
export class Stains {
  constructor(tex, big, small, h) {
    // deux réserves dans le même tampon : les gouttelettes, très nombreuses, ne chassent pas les flaques et les grandes gerbes
    const max = (this.max = big + small);
    this.big = big;
    this.i = this.j = 0;
    this.ni = this.nj = 0; // nées depuis le dernier envoi
    this.h = h;
    this.t = 0;
    this.pres = new Int8Array(72 * 112); // route (1) ou non (-1), par quart de case, connu à la première tache
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.A = lace(g, ['iA', 'iB', 'iC', 'iD'], max);
    g.instanceCount = 0;
    this.u = { uT: { value: 0 } };
    const m = new THREE.MeshLambertMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -6
    });
    m.onBeforeCompile = sh => {
      sh.uniforms.uT = this.u.uT;
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec4 iA, iB, iC, iD; uniform float uT; varying vec4 vS; varying float vF;`
        )
        .replace(
          '#include <uv_vertex>',
          `{ vec2 cell = vec2( mod( iB.z, 4. ), floor( iB.z / 4. ) ); vMapUv = ( cell + vec2( uv.x, iD.z < 0. ? uv.y : 1. - uv.y ) ) / 4.; }`
        )
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3( iD.x, sqrt( max( .1, 1. - iD.x * iD.x - iD.y * iD.y ) ), iD.y );')
        .replace(
          '#include <begin_vertex>',
          `float age = uT - iC.x, gr = iC.z > 0. ? mix( .16, 1., 1. - exp( -max( age, 0. ) * iC.z ) ) : .72 + .28 * smoothstep( 0., .09, age );
          vec2 sp = position.xz * vec2( iA.w, iA.w * abs( iD.z ) ) * gr, sq = sp.x * iB.xy + sp.y * vec2( iB.y, -iB.x );
          vec3 transformed = vec3( iA.x + sq.x, iA.y + .02 - ( iD.x * sq.x + iD.y * sq.y ) / objectNormal.y, iA.z + sq.y );
          if ( age < 0. || age > iC.y ) transformed = vec3( 0., -50., 0. );
          // sur un pont, écart à l'axe du tablier : la tache s'arrête au garde-corps
          float ra = fract( iD.w ) * 6.2831853; vec2 rw = sq;
          vF = smoothstep( .45, 1., age / max( iC.y, .1 ) );
          vS = vec4( iB.w * smoothstep( 0., .05, age ), smoothstep( 2.6, 7., age ), iC.w, iD.w > .5 ? ( floor( iD.w ) - 2000. ) * .001 + dot( rw, vec2( cos( ra ), -sin( ra ) ) ) : 0. );`
        );
      // profondeur avancée de 5 centièmes de case : un sol bombé ou un talus ne coupe plus les grandes taches
      sh.vertexShader = sh.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        { vec4 near = projectionMatrix * ( mvPosition + vec4( 0., 0., .05, 0. ) ); gl_Position.z = near.z / near.w * gl_Position.w; }`
      );
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vS; varying float vF;')
        .replace(
          '#include <alphamap_fragment>',
          `float th = diffuseColor.a, wetR = diffuseColor.r * 3., eau = step( vS.z, -.5 ), suie = max( vS.z, 0. );
          // couche mince : plus rouge et plus franche, sinon elle vire au mauve sur la neige
          diffuseColor.rgb *= mix( vec3( 1.7, .60, .50 ), vec3( 1. ), smoothstep( .15, .8, th ) );
          // en s'effaçant, la tache se retire par ses bords minces : un disque pâle ne reste jamais
          float reste = vS.x * min( 1., ( 1. - vF ) * 1.7 );
          diffuseColor.a = smoothstep( .03 + .6 * vF, .7 + .3 * vF, th ) * reste * .93 * ( 1. - smoothstep( .655, .672, abs( vS.w ) ) );
          // le sang sèche : du rouge vif à un brun de terre sombre et mat ; suie = 1 : noir de fumée
          diffuseColor.rgb *= vec3( .46, .37, .27 ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .058, .019, .012 ) * ( .7 + .6 * th ), vS.y * .9 ); diffuseColor.a *= 1. - .1 * vS.y;
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .016, .014, .012 ), suie );
          // dilué dans l'eau (vS.z = -1) : nuage rouge aux bords fondus
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .30, .012, .010 ), eau );
          diffuseColor.a = mix( diffuseColor.a, min( 1., th * 1.25 ) * vS.x * ( 1. - vF ), eau );
          float wetK = smoothstep( .45, .9, th ) * ( 1. - suie ) * ( 1. - eau ) * reste * max( 0., 1. - vS.y * 2.2 ) * ( 1. - smoothstep( .0012, .0036, length( fwidth( vMapUv ) ) ) ); float wetH = th * .5 + wetR; vec2 wetN = vec2( dFdx( wetH ), dFdy( wetH ) );`
        )
        // sang frais : reflets du soleil sur les bords bombés de la flaque
        .replace(
          '#include <opaque_fragment>',
          `#if NUM_DIR_LIGHTS > 0
            { vec3 wh = normalize( directionalLights[ 0 ].direction + normalize( vViewPosition ) );
              // seulement ce que le relief ajoute : une nappe plate ne doit pas blanchir d'un bloc
              float w0 = saturate( dot( normal, wh ) ), w1 = saturate( dot( normalize( normal - vec3( clamp( wetN * 5., -.9, .9 ), 0. ) ), wh ) );
              outgoingLight += directionalLights[ 0 ].color * ( wetK * .05 * max( 0., pow( w1, 48. ) - pow( w0, 48. ) ) ); }
          #endif
          #include <opaque_fragment>`
        );
    };
    m.customProgramCacheKey = () => 'taches10';
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }
  /** la route passe-t-elle ici ? */
  route(x, z) {
    const m = this.map,
      i = Math.floor((x + 4) * 4),
      j = Math.floor((z + 5) * 4);
    if (!m || !m.roadDist || i < 0 || i > 71 || j < 0 || j > 111) return false;
    return (this.pres[j * 72 + i] ||= m.roadDist(x, z) < 0.6 ? 1 : -1) > 0;
  }
  /** o : { x, z, s demi-taille, dx, dz sens de l'axe X de la case, c case, a opacité, life, wait retard, grow vitesse de croissance, asp étirement (négatif : image retournée), soot, y hauteur imposée, à plat (eau) } */
  add(o) {
    const { x, z } = o,
      d = Math.hypot(o.dx ?? 1, o.dz ?? 0),
      dx = d > 1e-6 ? (o.dx ?? 1) / d : 1, // sens seulement : la longueur ne doit pas changer la taille
      dz = d > 1e-6 ? (o.dz ?? 0) / d : 0,
      e = Math.min(0.25, o.s * 0.6),
      h = this.h,
      deck = o.y === undefined && onBridge(this.map, x, z),
      flat = deck || o.y !== undefined,
      y = o.y ?? h(x, z);
    let nx = flat ? 0 : (h(x - e, z) - h(x + e, z)) / (2 * e),
      nz = flat ? 0 : (h(x, z - e) - h(x, z + e)) / (2 * e);
    const l = Math.hypot(nx, 1, nz);
    if (l > 1.5) return; // paroi : une tache à plat n'y ressemblerait à rien
    nx /= l;
    nz /= l;
    // gouttelettes et grandes taches ont chacune leur anneau dans le tampon
    const small = o.s < 0.125 && !o.grow,
      j = (small ? this.big + (this.j++ % (this.max - this.big)) : this.i++ % this.big) * 16,
      A = this.A.array;
    if (small) this.nj++;
    else this.ni++;
    A[j] = x;
    A[j + 1] = y;
    A[j + 2] = z;
    A[j + 3] = o.s;
    A[j + 4] = dx;
    A[j + 5] = dz;
    A[j + 6] = o.c;
    A[j + 7] = o.a ?? 0.95;
    A[j + 8] = this.t + (o.wait || 0);
    A[j + 9] = o.life || R(...(this.route(x, z) ? TACHE.route : TACHE.champ));
    A[j + 10] = o.grow || 0;
    A[j + 11] = o.soot ? 1 : o.y !== undefined ? -1 : 0;
    A[j + 12] = nx;
    A[j + 13] = nz;
    A[j + 14] = o.asp || 1;
    // partie entière : écart à l'axe du pont, en millièmes, plus 2000 ; partie décimale : cap de sa largeur, en tours
    A[j + 15] = deck ? Math.round(rail.lat * 1000) + 2000 + Math.min(0.9999, ((Math.atan2(-rail.nz, rail.nx) / 6.2831853 + 1) % 1) + 1e-5) : 0;
    this.g.instanceCount = this.j ? this.max : Math.min(this.i, this.big);
    this.mesh.visible = true;
  }
  /** envoie en une ou deux fois tout ce qui est né depuis la dernière image */
  flush() {
    if (this.ni) sendRing(this.A, 16, 0, this.big, this.i, this.ni);
    if (this.nj) sendRing(this.A, 16, this.big, this.max - this.big, this.j, this.nj);
    this.ni = this.nj = 0;
  }
  step(dt) {
    this.u.uT.value = this.t += dt;
  }
  clear() {
    this.i = this.j = this.ni = this.nj = this.g.instanceCount = 0;
    this.mesh.visible = false;
    // durées remises à zéro : une case déjà servie ne doit pas réapparaître
    this.A.array.fill(0);
    this.A.clearUpdateRanges();
    this.A.needsUpdate = true;
  }
  dispose() {
    this.g.dispose();
    this.mesh.material.dispose();
  }
}

// ------------------------------------------------------------------ sang en vol
/**
 * Gouttes, gerbes et brumes en l'air. Chacune est écrite une seule fois à sa naissance ; chute, freinage, taille et fondu se calculent dans le
 * nuanceur. Rien à recalculer ni à renvoyer ensuite, aucun objet créé, quel que soit le carnage.
 */
class Vol {
  constructor(tex, max) {
    this.max = max;
    this.i = this.n = 0; // écrites en tout, et depuis le dernier envoi
    this.t = this.end = 0;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.A = lace(g, ['iA', 'iB', 'iC', 'iD', 'iE'], max);
    g.instanceCount = 0;
    this.u = { t: { value: tex }, uT: { value: 0 } };
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.u,
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendEquation: THREE.AddEquation,
        // iA : départ, naissance ; iB : vitesse, durée ; iC : taille au départ, à la fin, angle, rotation ; iD : couleur, opacité ; iE : freinage, pesanteur, case, part de fondu
        vertexShader: `attribute vec4 iA, iB, iC, iD, iE; uniform float uT; varying vec2 vU; varying vec4 vC;
          void main() {
            float t = uT - iA.w, f = t / max( iB.w, 1e-3 ); vC = vec4( 0. ); vU = vec2( 0. ); gl_Position = vec4( 2., 2., 2., 1. );
            if ( t < 0. || f >= 1. ) return;
            vec3 p = iA.xyz + iB.xyz * ( iE.x > 0. ? ( 1. - exp( -iE.x * t ) ) / iE.x : t ); p.y -= .5 * iE.y * t * t;
            float s = mix( iC.x, iC.y, 1. - ( 1. - f ) * ( 1. - f ) ), r = iC.z + iC.w * t, c = cos( r ), n = sin( r );
            vec4 mv = viewMatrix * vec4( p, 1. );
            // au ras de l'objectif une goutte couvrirait l'écran : elle s'efface avant
            float near = 1. - smoothstep( .28, .75, s * projectionMatrix[ 1 ][ 1 ] / max( .05, -mv.z ) );
            if ( near < .01 ) return;
            mv.xy += mat2( c, n, -n, c ) * position.xy * s; mv.xyz *= max( .3, 1. + s * .35 / mv.z );
            gl_Position = projectionMatrix * mv; vec2 q = position.xy * .5 + .5; vU = vec2( mod( iE.z, 4. ) + q.x, floor( iE.z / 4. ) + 1. - q.y ) / 4.;
            vC = vec4( iD.rgb, iD.a * near * min( 1., ( 1. - f ) / iE.w ) ); }`,
        fragmentShader: `uniform sampler2D t; varying vec2 vU; varying vec4 vC; void main() { vec4 c = texture2D( t, vU ); float a = c.a * vC.a; gl_FragColor = vec4( c.rgb * vC.rgb * a, a ); }`
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }
  /** o : fiche (voir Blood.fiche) */
  add(x, y, z, c, o) {
    const A = this.A.array,
      j = (this.i++ % this.max) * 20;
    this.n++;
    A[j] = x;
    A[j + 1] = y;
    A[j + 2] = z;
    A[j + 3] = this.t;
    A[j + 4] = o.vx;
    A[j + 5] = o.vy;
    A[j + 6] = o.vz;
    A[j + 7] = o.life;
    A[j + 8] = o.s0;
    A[j + 9] = o.s1;
    A[j + 10] = o.rot;
    A[j + 11] = o.vr;
    A[j + 12] = o.r;
    A[j + 13] = o.g;
    A[j + 14] = o.b;
    A[j + 15] = o.a;
    A[j + 16] = o.drag;
    A[j + 17] = o.grav;
    A[j + 18] = c;
    A[j + 19] = o.fout;
    this.end = Math.max(this.end, this.t + o.life);
  }
  step(dt) {
    this.u.uT.value = this.t += dt;
    this.mesh.visible = this.t < this.end;
    if (this.t > 600 && !this.mesh.visible) this.clear(); // l'horloge garde sa précision en simple flottant
  }
  flush() {
    if (!this.n) return;
    sendRing(this.A, 20, 0, this.max, this.i, this.n);
    this.n = 0;
    this.g.instanceCount = Math.min(this.i, this.max);
  }
  clear() {
    this.i = this.n = this.t = this.end = this.g.instanceCount = 0;
    this.mesh.visible = false;
  }
  dispose() {
    this.g.dispose();
    this.mesh.material.dispose();
  }
}

/** écrans entiers de sang en vol admis à la fois, et tranches de temps (dixièmes de seconde) où l'on note quand chaque goutte s'éteint */
const VEIL = 1.6,
  SLOTS = 48;
let sheet = null;
export class Blood {
  constructor(fx, height) {
    this.fx = fx;
    this.k = fx.k ?? 1;
    this.h = height;
    this.group = new THREE.Group();
    this.sky = 0;
    this.heat = 0;
    this.cover = new Float32Array(26 * 40); // surface tachée par carré de 0,7 case
    this.dryT = 0;
    this.see = () => true; // (x, y, z, rayon) : dans le champ ; posé par units.js
    this.eye = null; // place de la caméra (tableau de 3 nombres)
    this.zoom = 2.6; // hauteur d'un objet d'une case à une case de distance, en demi-écrans
    this.veil = 0; // écrans entiers couverts par le sang en vol
    this.off = new Float32Array(SLOTS);
    this.slot = this.clk = 0;
    /** fiche de la goutte en cours, réutilisée : aucun objet créé par goutte */
    this.o = { vx: 0, vy: 0, vz: 0, life: 1, s0: 0, s1: 0, rot: 0, vr: 0, r: 1, g: 1, b: 1, a: 1, drag: 0, grav: 0, fout: 0.45 };
  }
  async load() {
    // la planche est gardée d'une carte à l'autre
    if (!sheet) sheet = await loadTex('assets/fx/blood.webp', true);
    if (this.bat) return;
    this.bat = new Vol(sheet, Math.ceil(720 * this.k));
    this.sol = new Stains(sheet, Math.ceil(900 * this.k), Math.ceil(620 * this.k), this.h);
    this.sol.map = this.map;
    this.group.add(this.bat.mesh, this.sol.mesh);
  }
  dispose() {
    if (!this.bat) return;
    this.bat.dispose();
    this.sol.dispose();
  }
  clear() {
    if (!this.bat) return;
    this.bat.clear();
    this.sol.clear();
    this.cover.fill(0);
    this.off.fill(0);
    this.veil = 0;
  }
  step(dt, map) {
    this.map = map;
    if (!this.bat) return;
    this.sol.map = map;
    this.heat = Math.max(0, this.heat - dt * 9);
    if ((this.dryT += dt) > 1) {
      const dry = Math.exp(-this.dryT / 9);
      for (let i = 0; i < this.cover.length; i++) this.cover[i] *= dry;
      this.dryT = 0;
    }
    this.bat.step(dt);
    this.sol.step(dt);
    // gouttes éteintes depuis la dernière image
    const now = Math.floor((this.clk += dt) * 10);
    for (let n = Math.min(SLOTS, now - this.slot); n > 0; n--) {
      const i = (this.slot + n) % SLOTS;
      this.veil = Math.max(0, this.veil - this.off[i]);
      this.off[i] = 0;
    }
    this.slot = now;
  }
  /** tout ce qui est né dans l'image part en un ou deux envois */
  flush() {
    if (!this.bat) return;
    this.bat.flush();
    this.sol.flush();
  }
  /** les particules ne reçoivent pas la lumière de la scène : on l'estime une fois pour que le sang ne brille jamais */
  get lum() {
    if (!this.sky) {
      let s = this.group;
      while (s.parent) s = s.parent;
      const sun = s.children.find(o => o.isDirectionalLight);
      this.sky = sun ? clamp(sun.intensity * 0.17 + (s.environmentIntensity ?? 0.6) * 0.3, 0.16, 0.86) : 0.8;
    }
    return this.sky * R(0.85, 1.08);
  }
  /** 1 : eau, 2 : lave, 0 : terre ferme, tablier d'un pont ou glace, qui portent */
  wet(x, z) {
    const m = this.map;
    if (!m || !m.water || !m.water.length || this.water === 'ice' || waterDist(m, x, z) > 0.06) return 0; // l'eau mouille un peu au-delà du trait de rive
    if ((m.deck && m.deck(x, z) !== null) || this.h(x, z) > SURF - 0.02) return 0;
    return this.water === 'lava' ? 2 : 1;
  }
  /** au bord d'une coulée de lave, une tache de demi-taille s déborderait sur la roche en fusion : le sang y brûle aussitôt */
  sears(x, z, s) {
    const m = this.map;
    return this.water === 'lava' && !!m && m.water.length > 0 && waterDist(m, x, z) < s * 0.5 + 0.1 && !(m.deck && m.deck(x, z) !== null);
  }
  /** quelque chose tombe à l'eau en (x,z) : gerbe de taille s et sang dilué qui s'étale ; dans la lave, il s'embrase ; red : quantité de sang (0 à 1) */
  plunge(x, z, s, red, w = 1) {
    const F = this.fx;
    if (w === 2) {
      if (!F.flame || !this.see(x, SURF, z, 0.6)) return;
      for (let i = s > 0.3 ? 5 : 2; i > 0; i--)
        F.flame(x + R(-0.5, 0.5) * s, SURF + 0.02, z + R(-0.5, 0.5) * s, R(0.3, 0.55) * (0.3 + s), 0, R(0.35, 0.7), 0, R(0.4, 0.8));
      if (F.puff && s > 0.3) F.puff(x, SURF + 0.15, z, 0.3, 0.1, 0.5, 1.6, 0.5);
      return;
    }
    if (F.splash && this.see(x, SURF, z, 0.6)) F.splash(x, z, s);
    if (red > 0 && this.sol)
      this.sol.add({
        x,
        z,
        y: SURF,
        dx: R(-1, 1),
        dz: R(-1, 1),
        s: s * R(1.1, 1.6),
        c: MIST,
        grow: R(0.5, 0.9),
        wait: 0.1,
        a: 0.75 * red,
        life: R(5, 8)
      });
  }
  /** moins de particules quand tout explode en même temps, ou quand le sang en l'air couvre déjà l'écran (caméra au ras du sol) */
  n(x) {
    const f = ((x * this.k) / (1 + this.heat * 0.05)) * clamp(1.6 - (this.veil / VEIL) * 1.2, 0.12, 1);
    return Math.floor(f) + (P(f % 1) ? 1 : 0);
  }
  /** angle à l'écran d'une direction du monde */
  ang(x, y, z) {
    const a = this.fx.cam ? this.fx.cam.az || 0 : 0,
      c = Math.cos(a),
      s = Math.sin(a);
    return Math.atan2(y * 0.52 - (x * s + z * c) * 0.85, x * c - z * s);
  }
  /** fiche remise à neuf : couleur du sang sous la lumière du moment, multipliée par (r, g, b) */
  fiche(r = 1.5, g = 0.95, b = 0.9) {
    const o = this.o,
      l = this.lum;
    o.vx = o.vy = o.vz = o.vr = o.drag = o.grav = 0;
    o.life = o.a = 1;
    o.fout = 0.45;
    o.rot = R(0, 6.28);
    o.r = l * r;
    o.g = l * g;
    o.b = l * b;
    return o;
  }
  /** lance la fiche en cours depuis (x, y, z) avec l'image c */
  put(x, y, z, c) {
    const o = this.o,
      E = this.eye;
    this.bat.add(x, y, z, c, o);
    if (!E) return;
    // part de l'écran qu'elle couvrira
    const a = Math.max(o.s0, o.s1) * this.zoom * 0.8, // l'image d'une goutte ne remplit pas sa case
      d = (x - E[0]) ** 2 + (y - E[1]) ** 2 + (z - E[2]) ** 2,
      q = Math.min(1, (a * a) / Math.max(0.01, d));
    this.veil += q;
    this.off[(this.slot + 1 + Math.min(SLOTS - 2, Math.ceil(o.life * 10))) % SLOTS] += q;
  }
  stain(o) {
    if (!this.bat || this.wet(o.x, o.z) || this.sears(o.x, o.z, o.s)) return;
    if (o.s >= 0.125) {
      // sol déjà couvert : on n'en rajoute plus, les gerbes restent distinctes au lieu de former un tapis
      const i = (Math.floor(clamp(o.z + 4, 0, 27.9) / 0.7) * 26 + Math.floor(clamp(o.x + 4, 0, 18.1) / 0.7)) | 0,
        full = this.cover[i] / 0.49;
      if (full > 0.42 && !P((1.35 - full) / 1.1)) return;
      this.cover[i] += o.s * o.s * (o.asp ? Math.abs(o.asp) : 1) * 1.1;
    }
    this.sol.add(o);
  }
  /** projection au sol dans le sens du coup */
  splat(x, z, dx, dz, s, o = {}) {
    s *= 0.8;
    const c = o.c ?? pick(SPLAT),
      a = R(-0.16, 0.16),
      ux = dx * Math.cos(a) - dz * Math.sin(a),
      uz = dx * Math.sin(a) + dz * Math.cos(a);
    // la case 8, 9, 10 part de x = -0,7
    this.stain({ x: x + ux * s * 0.62, z: z + uz * s * 0.62, dx: ux, dz: uz, s, asp: P(0.5) ? 1 : -1, wait: 0.13, ...o, c });
  }
  /** goutte ou lambeau en chute libre : la tache apparaît là où il retombe ; hors du champ, seule la tache compte */
  fall(x, y, z, vx, vy, vz, c, s, mark, a = 1) {
    const h = Math.max(0.05, y - this.h(x, z)),
      T = (vy + Math.sqrt(vy * vy + 2 * G * h)) / G,
      flesh = c >= 6;
    if (this.see(x, y, z, 1.2)) {
      const o = this.fiche();
      o.vx = vx;
      o.vy = vy;
      o.vz = vz;
      o.grav = G;
      o.life = T;
      o.s0 = s;
      o.s1 = flesh ? s : s * 0.8;
      o.fout = 0.01;
      o.a = a;
      if (flesh) o.vr = R(-14, 14);
      else o.rot = this.ang(vx, vy * 0.3, vz);
      this.put(x, y, z, c);
    }
    if (mark && T < 3)
      this.stain({
        x: x + vx * T,
        z: z + vz * T,
        dx: vx,
        dz: vz,
        s: mark * 0.6,
        c: flesh ? (P(0.55) ? ROUND : DOTS) : P(0.6) ? DOTS : ROUND,
        wait: T,
        a: 0.92
      });
    return T;
  }
  /** impact : gerbe, brume et gouttes dans la direction (dx,dz) ; p = violence (0,3 blessure, 1 balle, 3 déchiqueté) */
  burst(x, y, z, dx, dz, p = 1, mist = 1) {
    if (!this.bat) return;
    const w = Math.sqrt(p);
    if (this.see(x, y, z, 0.8)) {
      this.heat += p;
      for (let i = this.n(0.9 + p * 0.9); i > 0; i--) {
        const a = R(-0.3, 0.3),
          ux = dx * Math.cos(a) - dz * Math.sin(a),
          uz = dx * Math.sin(a) + dz * Math.cos(a),
          s = R(0.15, 0.24) * w,
          vy = R(-0.1, 0.7),
          o = this.fiche(1.2, 0.8, 0.76);
        o.vx = ux * R(1, 2) * w;
        o.vy = vy;
        o.vz = uz * R(1, 2) * w;
        o.drag = 5;
        o.life = R(0.2, 0.36);
        o.s0 = s * 0.55;
        o.s1 = s * 1.5;
        o.rot = this.ang(ux, vy * 0.35, uz);
        o.a = 0.8;
        o.fout = 0.5;
        this.put(x + ux * s * 0.6, y, z + uz * s * 0.6, JET);
      }
      for (let i = this.n(mist * (0.8 + p * 0.8)); i > 0; i--) {
        const o = this.fiche();
        o.vx = dx * R(0.2, 0.8) * w;
        o.vy = R(0, 0.3);
        o.vz = dz * R(0.2, 0.8) * w;
        o.drag = 3;
        o.life = R(0.45, 0.95);
        o.s0 = 0.07 * w;
        o.s1 = R(0.24, 0.36) * w;
        o.vr = R(-0.5, 0.5);
        o.a = 0.32;
        o.fout = 0.85;
        this.put(x + dx * R(0, 0.16) * w, y + R(-0.05, 0.08), z + dz * R(0, 0.16) * w, MIST);
      }
    }
    for (let i = this.n(2 + p * 5); i > 0; i--) {
      const sp = R(0.4, 2.6) * w,
        a = R(-0.55, 0.55),
        ux = dx * Math.cos(a) - dz * Math.sin(a),
        uz = dx * Math.sin(a) + dz * Math.cos(a);
      this.fall(
        x,
        y + R(-0.05, 0.05),
        z,
        ux * sp,
        R(0.1, 1.5) * w,
        uz * sp,
        P(0.45) ? DROPS : P(0.5) ? DROP : pick(STRING),
        R(0.03, 0.062) * (0.6 + 0.4 * w),
        P(0.16) ? R(0.05, 0.11) : 0
      );
    }
  }
  /** nuage rouge, visible de toute la carte : (dx,dz) sens du coup, s rayon final */
  cloud(x, y, z, dx, dz, s, a = 0.8) {
    if (!this.bat || !this.see(x, y, z, 1)) return;
    this.heat += 1;
    for (let i = Math.max(1, this.n(3)); i > 0; i--) {
      const o = this.fiche(1.05, 0.72, 0.7);
      o.vx = dx * R(0.3, 1.5) * s + R(-0.2, 0.2);
      o.vy = R(0.05, 0.5) * s;
      o.vz = dz * R(0.3, 1.5) * s + R(-0.2, 0.2);
      o.drag = 3.2;
      o.life = R(0.6, 1.25);
      o.s0 = s * 0.3;
      o.s1 = s * R(0.75, 1.15);
      o.vr = R(-0.4, 0.4);
      o.a = a * 0.4;
      o.fout = 0.9;
      this.put(x + dx * R(0, 0.3) * s, y + R(-0.2, 0.25) * s, z + dz * R(0, 0.3) * s, MIST);
    }
  }
  /** pluie fine de sang qui retombe après une grosse explosion */
  rain(x, z, r, n) {
    if (!this.bat) return;
    for (let i = this.n(n); i > 0; i--) {
      const a = R(0, 6.28),
        d = r * Math.sqrt(Math.random()),
        X = x + Math.cos(a) * d,
        Z = z + Math.sin(a) * d;
      this.fall(
        X,
        this.h(X, Z) + R(0.8, 2.6),
        Z,
        R(-0.12, 0.12),
        R(-0.9, 0),
        R(-0.12, 0.12),
        P(0.6) ? DROPS : DROP,
        R(0.028, 0.06),
        P(0.45) ? R(0.06, 0.13) : 0,
        0.9
      );
    }
  }
  /** lambeaux de chair projetés tout autour, qui restent au sol */
  chunks(x, y, z, n, up, dx = 0, dz = 0, spread = 1) {
    if (!this.bat) return;
    for (let i = this.n(n); i > 0; i--) {
      const a = R(0, 6.28),
        s = R(0.2, 1.3) * spread,
        vx = Math.cos(a) * s + dx * R(0, 1.2),
        vz = Math.sin(a) * s + dz * R(0, 1.2),
        vy = R(0.5, 1) * up,
        z0 = R(0.03, 0.062),
        T = this.fall(x, y, z, vx, vy, vz, pick(FLESH), z0, R(0.05, 0.1));
      if (P(0.75)) this.stain({ x: x + vx * T, z: z + vz * T, dx: Math.cos(a), dz: Math.sin(a), s: z0 * 0.95, c: pick(FLESH), wait: T, a: 1 });
    }
  }
}

// ------------------------------------------------------------------ petits débris : casques, bottes, lambeaux, côtes, entrailles
/** un seul maillage pour tous : chaque débris occupe une case du tampon, réécrite tant qu'il bouge, puis plus jamais */
const DV = 56, // sommets et triangles par case
  DT = 88;
const KINDS = (() => {
  const K = {},
    TAU = Math.PI * 2,
    rnd = n => {
      const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
  const make = () => {
    const P = [],
      N = [],
      C = [],
      I = [];
    const g = {
      P,
      N,
      C,
      I,
      /** tube le long de pts ; col(i) = couleur de l'anneau i */
      tube(pts, rs, n, col, sq = 1) {
        const a = P.length / 3,
          m = pts.length,
          T = pts.map((p, i) => new V3(...pts[Math.min(m - 1, i + 1)]).sub(new V3(...pts[Math.max(0, i - 1)])).normalize());
        for (let i = 0; i < m; i++) {
          const t = T[i],
            x = new V3(0.31, 0.9, 0.3);
          x.addScaledVector(t, -x.dot(t)).normalize();
          const y = t.clone().cross(x);
          for (let k = 0; k < n; k++) {
            const w = ((k + 0.5) / n) * TAU,
              c = Math.cos(w),
              s = Math.sin(w) * sq,
              d = x.clone().multiplyScalar(c).addScaledVector(y, s);
            P.push(pts[i][0] + d.x * rs[i], pts[i][1] + d.y * rs[i], pts[i][2] + d.z * rs[i]);
            if (i === 0 || i === m - 1) d.addScaledVector(t, i ? 0.8 : -0.8);
            d.normalize();
            N.push(d.x, d.y, d.z);
            const q = col(i),
              l = 0.78 + 0.44 * rnd(a + i * n + k);
            C.push(q[0] * l, q[1] * l, q[2] * l);
          }
        }
        for (let i = 0; i < m - 1; i++)
          for (let k = 0; k < n; k++) {
            const p = a + i * n + k,
              r = a + i * n + ((k + 1) % n);
            I.push(p, r, r + n, p, r + n, p + n);
          }
        for (let k = 1; k < n - 1; k++) {
          const e = a + (m - 1) * n;
          I.push(a, a + k + 1, a + k, e, e + k, e + k + 1);
        }
        return g;
      },
      /** lambeau : boule de 12 sommets déformée */
      lump(at, sx, sy, sz, seed, col) {
        const a = P.length / 3,
          t = (1 + Math.sqrt(5)) / 2,
          V = [
            [-1, t, 0],
            [1, t, 0],
            [-1, -t, 0],
            [1, -t, 0],
            [0, -1, t],
            [0, 1, t],
            [0, -1, -t],
            [0, 1, -t],
            [t, 0, -1],
            [t, 0, 1],
            [-t, 0, -1],
            [-t, 0, 1]
          ];
        V.forEach((p, i) => {
          const d = new V3(...p).normalize(),
            r = 0.62 + 0.62 * rnd(seed * 17 + i);
          P.push(at[0] + d.x * r * sx, at[1] + d.y * r * sy, at[2] + d.z * r * sz);
          N.push(d.x, d.y, d.z);
          const q = col(rnd(seed * 31 + i * 3));
          C.push(q[0], q[1], q[2]);
        });
        for (const f of '0 11 5 0 5 1 0 1 7 0 7 10 0 10 11 1 5 9 5 11 4 11 10 2 10 7 6 7 1 8 3 9 4 3 4 2 3 2 6 3 6 8 3 8 9 4 9 5 2 4 11 6 2 10 8 6 7 9 8 1'.split(
          ' '
        ))
          I.push(a + +f);
        return g;
      }
    };
    return g;
  };
  const RED = [0.23, 0.009, 0.008],
    DARK = [0.075, 0.003, 0.003],
    PINK = [0.4, 0.1, 0.078],
    BONE = [0.5, 0.41, 0.3],
    meat = q => (q < 0.36 ? DARK : q < 0.86 ? RED : PINK);
  // casque : calotte, bord roulé, intérieur sombre ; couleur 1 = teinte de l'uniforme (remplacée à la pose)
  {
    const g = make();
    g.tube(
      [
        [0, -0.02, 0],
        [0, 0.025, 0],
        [0, 0.085, -0.004],
        [0, 0.12, -0.006]
      ],
      [0.142, 0.134, 0.098, 0.04],
      9,
      i => (i === 0 ? [0.55, 0.55, 0.55] : [1, 1, 1])
    );
    g.lump([0, -0.012, 0], 0.115, 0.012, 0.12, 3, q => (q < 0.5 ? DARK : [0.02, 0.018, 0.016]));
    K.helmet = { ...g, r: 0.05, tint: 27 + 9 };
  }
  // botte avec le moignon de la cheville
  {
    const g = make(),
      L = [0.045, 0.034, 0.026];
    g.tube(
      [
        [0, 0.035, 0.17],
        [0, 0.05, 0.1],
        [0, 0.055, 0.0],
        [0, 0.055, -0.075]
      ],
      [0.04, 0.056, 0.058, 0.045],
      6,
      () => L
    );
    g.tube(
      [
        [0, 0.05, -0.03],
        [0, 0.16, -0.03],
        [0, 0.185, -0.028]
      ],
      [0.056, 0.052, 0.036],
      6,
      i => (i < 2 ? L : RED)
    );
    g.tube(
      [
        [0.004, 0.17, -0.03],
        [0.008, 0.235, -0.02]
      ],
      [0.018, 0.013],
      4,
      () => BONE
    );
    K.boot = { ...g, r: 0.045 };
  }
  {
    const g = make();
    g.lump([0, 0, 0], 0.1, 0.055, 0.075, 5, meat);
    K.meat1 = { ...g, r: 0.04 };
  }
  {
    const g = make();
    g.lump([0, 0, 0], 0.07, 0.05, 0.13, 11, meat);
    g.tube(
      [
        [0.01, 0.005, 0.08],
        [0.02, 0.02, 0.21]
      ],
      [0.02, 0.014],
      4,
      () => BONE
    );
    K.meat2 = { ...g, r: 0.04 };
  }
  // morceau de cage thoracique
  {
    const g = make();
    g.lump([0, 0, -0.03], 0.13, 0.05, 0.15, 23, meat);
    for (let i = 0; i < 3; i++) {
      const z = -0.1 + i * 0.075;
      g.tube(
        [
          [-0.12, 0.02, z],
          [-0.03, 0.085, z + 0.01],
          [0.07, 0.075, z + 0.02],
          [0.14, 0.03, z + 0.03]
        ],
        [0.012, 0.013, 0.012, 0.008],
        3,
        k => (k === 0 ? RED : BONE)
      );
    }
    K.rib = { ...g, r: 0.05 };
  }
  {
    const g = make(),
      p = [];
    for (let i = 0; i < 9; i++) p.push([0.09 * Math.sin(i * 1.15), 0.012 * Math.cos(i * 2.1), -0.2 + i * 0.05]);
    g.tube(p, [0.018, 0.027, 0.024, 0.029, 0.025, 0.028, 0.024, 0.027, 0.015], 5, i => (i % 3 ? PINK : RED));
    K.gut = { ...g, r: 0.025 };
  }
  // esquille
  {
    const g = make();
    g.tube(
      [
        [0, 0, -0.07],
        [0.008, 0.006, 0],
        [0, 0, 0.08]
      ],
      [0.014, 0.018, 0.006],
      4,
      i => (i ? BONE : RED)
    );
    K.bone = { ...g, r: 0.015 };
  }
  // sac et gilet déchirés
  {
    const g = make(),
      c = [0.06, 0.055, 0.04];
    g.lump([0, 0, 0], 0.15, 0.09, 0.19, 31, q => [c[0] * (0.6 + q), c[1] * (0.6 + q), c[2] * (0.6 + q)]);
    K.pack = { ...g, r: 0.07 };
  }
  for (const k in K) {
    const g = K[k];
    if (g.P.length / 3 > DV || g.I.length / 3 > DT) throw new Error('débris trop lourd : ' + k + ' ' + g.P.length / 3 + ' ' + g.I.length / 3);
  }
  return K;
})();

export class Debris {
  constructor(max, h) {
    this.max = max;
    this.h = h;
    this.L = [];
    this.i = 0;
    const g = (this.g = new THREE.BufferGeometry()),
      at = n => {
        const a = new THREE.BufferAttribute(new Float32Array(max * DV * n), n);
        a.setUsage(THREE.DynamicDrawUsage);
        return a;
      };
    // place et normale dans un même tampon : un seul envoi pour ce qui bouge
    this.B = new THREE.InterleavedBuffer(new Float32Array(max * DV * 6), 6);
    this.B.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(this.B, 3, 0));
    g.setAttribute('normal', new THREE.InterleavedBufferAttribute(this.B, 3, 3));
    g.setAttribute('color', (this.C = at(3)));
    this.X = new THREE.BufferAttribute(new Uint16Array(max * DT * 3), 1);
    this.X.setUsage(THREE.DynamicDrawUsage);
    g.setIndex(this.X);
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0 });
    m.onBeforeCompile = sh => {
      sh.uniforms.uFill = fill;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uFill;')
        .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse += diffuseColor.rgb * uFill * 1.6;');
    };
    m.customProgramCacheKey = () => 'debris';
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    // premier dessin de l'image : three n'envoie un tampon d'indices qu'au moment du dessin, et un envoi au milieu de la passe la couperait en deux
    this.mesh.renderOrder = -9;
    this.on = Array(max).fill(null); // fiche de chaque case, réutilisée d'un débris à l'autre
    this.mv = new Uint8Array(max); // cases réécrites depuis le dernier envoi
    this.nw = new Uint8Array(max); // cases qui viennent de changer de débris
    this.dirty = this.born = false;
    this.im = 0; // compte d'images
  }
  /** kind : clé de KINDS ; tint : couleur de l'uniforme pour le casque ; flesh : laisse des taches ; char : brûlé (0 à 1) */
  add(kind, x, y, z, vx, vy, vz, k, tint, char = 0) {
    const K = KINDS[kind],
      n = this.i++ % this.max,
      old = this.on[n],
      o = old || { p: new V3(), v: new V3(), q: new THREE.Quaternion(), ax: new V3() };
    if (!old || old.out) this.L.push(o); // sinon la fiche est déjà dans la liste : le débris le plus ancien cède sa case
    o.out = false;
    o.kind = kind;
    o.K = K;
    o.n = n;
    o.p.set(x, y, z);
    o.v.set(vx, vy, vz);
    o.q.setFromEuler(turn.set(R(0, 6), R(0, 6), R(0, 6)));
    o.ax.set(R(-1, 1), R(-1, 1), R(-1, 1)).normalize();
    o.w = R(6, 16);
    o.k = k;
    o.r = K.r * k;
    o.flesh = kind !== 'helmet' && kind !== 'pack';
    o.red = kind[0] === 'm' || kind === 'rib' || kind === 'gut';
    o.drip = o.down = o.still = o.t = o.end = o.rest = o.redo = 0;
    o.flat = 0;
    o.gy = undefined;
    o.life = R(...RESTE.debris);
    this.on[n] = o;
    const C = this.C.array,
      a = n * DV * 3,
      X = this.X.array,
      b = n * DT * 3,
      l = 1 - char * 0.85,
      I = K.I;
    for (let i = 0; i < K.C.length; i++) {
      let c = K.C[i];
      if (tint && i < (K.tint || 0) * 3) c *= i % 3 === 0 ? tint.r : i % 3 === 1 ? tint.g : tint.b;
      C[a + i] = c * l;
    }
    for (let i = 0; i < DT * 3; i++) X[b + i] = n * DV + (i < I.length ? I[i] : 0);
    this.nw[n] = 1;
    this.born = true;
    this.g.setDrawRange(0, Math.min(this.i, this.max) * DT * 3);
    this.mesh.visible = true;
    return o;
  }
  write(o) {
    const K = o.K,
      A = this.B.array,
      { x, y, z, w } = o.q,
      k = o.k,
      fy = o.flat || 1,
      // matrice de rotation
      m0 = 1 - 2 * (y * y + z * z),
      m1 = 2 * (x * y - z * w),
      m2 = 2 * (x * z + y * w),
      m3 = 2 * (x * y + z * w),
      m4 = 1 - 2 * (x * x + z * z),
      m5 = 2 * (y * z - x * w),
      m6 = 2 * (x * z - y * w),
      m7 = 2 * (y * z + x * w),
      m8 = 1 - 2 * (x * x + y * y);
    for (let i = 0, a = o.n * DV * 6; i < K.P.length; i += 3, a += 6) {
      const px = K.P[i] * k,
        py = K.P[i + 1] * k,
        pz = K.P[i + 2] * k,
        nx = K.N[i],
        ny = K.N[i + 1],
        nz = K.N[i + 2];
      A[a] = o.p.x + m0 * px + m1 * py + m2 * pz;
      A[a + 1] = o.p.y + (m3 * px + m4 * py + m5 * pz) * fy;
      A[a + 2] = o.p.z + m6 * px + m7 * py + m8 * pz;
      A[a + 3] = m0 * nx + m1 * ny + m2 * nz;
      A[a + 4] = m3 * nx + m4 * ny + m5 * nz;
      A[a + 5] = m6 * nx + m7 * ny + m8 * nz;
    }
    this.mv[o.n] = 1;
    this.dirty = true;
  }
  /**
   * Plages de cases marquées dans f : deux au plus, de part et d'autre du plus grand trou. Sur iPhone chaque plage envoyée oblige à refaire tout le
   * tampon (la puce lit encore l'ancien) : mieux vaut quelques cases inchangées de plus que cinq copies.
   */
  runs(f, b, w) {
    if (b.updateRanges.length > 40) {
      b.clearUpdateRanges();
      b.addUpdateRange(0, this.max * w);
    }
    let a = -1, // première case marquée
      e = -1, // dernière vue
      t = 0, // plus grand trou, et les cases qui le bordent
      p = 0,
      q = 0;
    for (let i = 0; i < this.max; i++) {
      if (!f[i]) continue;
      if (a < 0) a = i;
      else if (i - e > t) {
        t = i - e;
        p = e;
        q = i;
      }
      e = i;
    }
    if (a < 0) return;
    if (t > 40) {
      b.addUpdateRange(a * w, (p + 1 - a) * w);
      a = q;
    }
    b.addUpdateRange(a * w, (e + 1 - a) * w);
    b.needsUpdate = true;
  }
  /** envoie ce qui a changé dans l'image */
  flush() {
    if (this.dirty) {
      this.runs(this.mv, this.B, DV * 6);
      this.mv.fill(0);
    }
    if (this.born) {
      this.runs(this.nw, this.C, DV * 3);
      this.runs(this.nw, this.X, DT * 3);
      this.nw.fill(0);
    }
    this.dirty = this.born = false;
  }
  /** b : sang (taches et gouttes), snd : bruit de chute */
  step(dt, b, gore, snd) {
    const L = this.L,
      pas = (this.im = (this.im + 1) & 3) === 0;
    let n = 0;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      if (o.end) {
        o.out = true;
        continue;
      }
      L[n++] = o;
      if (o.still && (o.t += dt) > o.life) {
        // il s'enfonce (tous au même pas, une image sur quatre : pas d'envoi à chaque image), puis sa case du tampon s'efface
        if (pas) {
          o.p.y -= dt * 0.36;
          o.redo = 1;
        }
        if (o.t > o.life + ENFONCE) {
          o.k = 0.0001;
          o.end = o.redo = 1;
        }
      }
      if (o.still && !o.redo) continue;
      if (!o.still && dt > 0) this.move(o, dt, b, gore, snd);
      o.redo = 0;
      this.write(o);
    }
    L.length = n;
  }
  move(o, dt, b, gore, snd) {
    o.t += dt;
    let g = this.h(o.p.x, o.p.z) + o.r;
    if (o.gy !== undefined && g - o.gy > 0.2 && g - o.p.y > 0.1) {
      o.p.x = o.bx;
      o.p.z = o.bz;
      o.v.x *= -0.35;
      o.v.z *= -0.35;
      g = o.gy;
    }
    o.gy = g;
    o.bx = o.p.x;
    o.bz = o.p.z;
    o.v.y -= G * dt;
    o.p.addScaledVector(o.v, dt);
    q.setFromAxisAngle(o.ax, o.w * dt);
    o.q.premultiply(q).normalize();
    const w = o.p.y < SURF ? b.wet(o.p.x, o.p.z) : 0;
    if (w) {
      // l'eau l'avale : sa case du tampon s'efface
      if (P(0.4)) b.plunge(o.p.x, o.p.z, 0.12, 0, w);
      o.k = 0.0001;
      o.end = 1;
      return;
    }
    if (o.p.y < g) {
      const hard = -o.v.y;
      o.p.y = g;
      o.v.y = hard > 0.6 ? hard * (o.red ? 0.12 : 0.32) : 0;
      const f = o.red ? 0.45 : 0.62;
      o.v.x *= f;
      o.v.z *= f;
      o.w *= 0.5;
      if (o.down++ === 0 && gore && o.flesh) {
        b.stain({ x: o.p.x, z: o.p.z, dx: o.v.x, dz: o.v.z, s: R(0.06, 0.12), c: P(0.5) ? ROUND : DOTS });
        if (P(0.3)) snd('impact_flesh', o.p.x, o.p.z, 0.14, 0.2);
      }
      if (hard < 0.6) {
        o.rest = (o.rest || 0) + dt;
        o.v.x *= 0.8;
        o.v.z *= 0.8;
        o.w *= 0.8;
        if (o.rest > 0.25 || Math.hypot(o.v.x, o.v.z) < 0.04) {
          o.still = 1;
          if (gore && o.red && P(0.5)) b.stain({ x: o.p.x, z: o.p.z, dx: R(-1, 1), dz: R(-1, 1), s: R(0.05, 0.09), c: pick(POOL), grow: 0.6 });
        }
      }
    } else if (gore && o.red && (o.drip -= dt) <= 0) {
      o.drip = 0.05 / b.k;
      b.fall(
        o.p.x,
        o.p.y,
        o.p.z,
        o.v.x * 0.35 + R(-0.15, 0.15),
        o.v.y * 0.35,
        o.v.z * 0.35 + R(-0.15, 0.15),
        P(0.5) ? DROPS : pick(STRING),
        R(0.024, 0.045),
        P(0.18) ? R(0.05, 0.1) : 0
      );
    }
  }
  /** souffle d'une explosion : ce qui traîne est relancé */
  blast(x, z, r, p) {
    for (const o of this.L) {
      const dx = o.p.x - x,
        dz = o.p.z - z,
        d = Math.hypot(dx, dz);
      if (d > r || o.t > o.life) continue;
      const f = (1 - d / r) * p,
        l = d || 1;
      o.v.set((dx / l) * f * R(0.5, 1.5) + R(-0.3, 0.3), R(0.8, 1.7) * f + 0.3, (dz / l) * f * R(0.5, 1.5) + R(-0.3, 0.3));
      o.w = R(5, 14);
      o.still = o.rest = o.flat = 0;
    }
  }
  clear() {
    this.L.length = 0;
    this.i = 0;
    this.on.fill(null);
    this.g.setDrawRange(0, 0);
    this.mesh.visible = false;
  }
  /** sang coupé par le joueur : seuls casques et sacs restent, l'intérieur des casques redevient sombre */
  clean() {
    const I = this.X.array,
      C = this.C.array;
    for (const o of this.L) {
      if (o.flesh) {
        o.end = 1;
        I.fill(o.n * DV, o.n * DT * 3, (o.n + 1) * DT * 3);
      } else for (let i = o.n * DV * 3, e = i + DV * 3; i < e; i += 3) if (C[i] > C[i + 1] * 4) C[i] = C[i + 1] = C[i + 2] = 0.015;
      this.nw[o.n] = 1;
      this.born = true;
    }
  }
  dispose() {
    this.g.dispose();
    this.mesh.material.dispose();
  }
}

// ------------------------------------------------------------------ corps et morceaux
const LEG = s => ['thigh' + s, 'shin' + s, 'foot' + s],
  SHIN = s => ['shin' + s, 'foot' + s],
  ARM = s => ['arm' + s, 'fore' + s],
  bits = L => L.reduce((m, b) => m | BIT[b], 0);
/** ce qu'on peut arracher : os emportés, os porteur de la plaie, point de l'articulation, rayon au sol (m), axe long du morceau */
const CUT = {};
for (const s of ['L', 'R']) {
  CUT['arm' + s] = { bones: ARM(s), own: 'torso', at: 'arm' + s, end: ['fore' + s, 'hand' + s], r: 0.055 };
  CUT['fore' + s] = { bones: ['fore' + s], own: 'arm' + s, at: 'fore' + s, end: ['fore' + s, 'hand' + s], r: 0.05 };
  CUT['leg' + s] = { bones: LEG(s), own: 'pelvis', at: 'thigh' + s, end: ['foot' + s, 'foot' + s], r: 0.085 };
  CUT['shin' + s] = { bones: SHIN(s), own: 'thigh' + s, at: 'shin' + s, end: ['foot' + s, 'foot' + s], r: 0.07 };
}
CUT.head = { bones: ['head'], own: 'torso', at: 'head', r: 0.13 };
CUT.upper = {
  bones: ['torso', 'head', ...ARM('L'), ...ARM('R')],
  own: 'pelvis',
  at: 'torso',
  end: ['torso', 'head'],
  from: ['torso', 'torso'],
  r: 0.14
};
CUT.trunk = { bones: ['torso'], own: 'pelvis', at: 'torso', end: ['torso', 'head'], from: ['torso', 'torso'], r: 0.14 };
CUT.seat = { bones: ['pelvis', 'thighL', 'thighR'], own: 'torso', at: 'torso', r: 0.12 };
CUT.gun = { bones: ['weapon'], end: ['weapon', 'muzzle0'], from: ['weapon', 'butt'], r: 0.03 };
for (const k in CUT) CUT[k].bits = bits(CUT[k].bones);
const LOWER = bits(['pelvis', ...LEG('L'), ...LEG('R')]),
  UPPER = ALL & ~LOWER,
  LEGS = bits([...LEG('L'), ...LEG('R')]),
  ARMS = bits([...ARM('L'), ...ARM('R')]);
/** sens de poussée prévu de chaque chute, dans le repère du soldat */
const PUSH = { F: 0, B: Math.PI, L: Math.PI / 2, R: -Math.PI / 2 };

const BLASTS = /^(cannon|mortar|javelin|missile|drone|mlrs|mine|strike|cruise|ac130)$/;
/** violence de chaque arme explosive : 1 = obus de char, 3 = missile de croisière */
const MIGHT = { cannon: 1.1, mortar: 1.6, javelin: 1.2, missile: 1.1, drone: 0.9, mlrs: 1.8, mine: 1, strike: 2.2, cruise: 3, ac130: 1.7 };
const LIMBS = ['legL', 'legR', 'shinL', 'shinR', 'armL', 'armR', 'foreL', 'foreR'],
  shuffle = L => {
    for (let i = L.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [L[i], L[j]] = [L[j], L[i]];
    }
    return L;
  };

/** corps au sol : une seule forme d'objet, resservie d'un mort à l'autre ; tous les champs sont posés par Corpses.body */
class Body {
  constructor() {
    this.S = this.pose = this.cuts = this.fx = this.m = null;
    this.stumps = [];
    this.keep = new THREE.Matrix4(); // place figée d'un corps immobile
  }
}
/** membre, tête, buste ou arme arraché ; champs posés par Corpses.piece */
class Bit {
  constructor() {
    this.S = this.m = this.long = null;
    this.c = new V3();
    this.p = new V3();
    this.v = new V3();
    this.q = new THREE.Quaternion();
    this.ax = new V3();
    this.axe = new V3();
    this.keep = new THREE.Matrix4();
  }
}

export class Corpses {
  constructor(units, blood) {
    this.u = units;
    this.b = blood;
    this.k = blood.k;
    this.L = [];
    this.bits = [];
    // plafonds visés, et corps récents qui portent encore une ombre ; en rafale, jamais plus de 20 % au-delà (voir room)
    this.max = this.k >= 1 ? 100 : this.k > 0.6 ? 70 : 42;
    this.maxBits = this.k >= 1 ? 96 : this.k > 0.6 ? 60 : 30;
    this.vieux = Math.round(26 * this.k); // parmi eux, corps (et autant de morceaux) déjà en retrait
    this.oldL = []; // fiches rendues, resservies au mort et au morceau suivants
    this.oldB = [];
    this.shade = this.k >= 1 ? 34 : this.k > 0.6 ? 20 : 8;
    this.junk = new Debris(this.k >= 1 ? 260 : this.k > 0.6 ? 180 : 90, blood.h);
    this.t = 0;
    this.cry = 0;
    this.crawlers = 0;
    this.rains = [];
    this.st = { a: 0, b: 0, k: 0, c: 0, d: 0, k2: 0, w: 0, mask: 0, bx: 0, bz: 0, blood: 0, sd: 0, char: 0, r: 1, g: 1, b2: 1 };
    this.noise = (n, x, z, vol, every) => this.snd(n, x, z, vol, every);
  }
  clear() {
    this.L.length = this.bits.length = this.rains.length = this.crawlers = 0;
    this.junk.clear();
  }
  dispose() {
    this.junk.dispose();
  }
  /** le joueur vient de couper le sang : les corps mutilés et leurs morceaux disparaissent, les autres restent */
  clean() {
    for (const b of this.L) {
      if (b.mask & ALL & ~(BIT.weapon | BIT.shield) || b.stumps.length) b.end = 1;
      b.cuts.length = b.fx.length = 0;
      b.pool = b.crawl = b.flat = b.frozen = 0;
      if (b.creep) b.dying = b.t; // celui qui rampait s'immobilise
    }
    for (const o of this.bits) if (!o.gun) o.end = 1;
    this.sweep(this.L);
    this.sweep(this.bits);
    this.rains.length = 0;
    this.junk.clean();
  }
  /** un même bruit n'est rejoué qu'après `every` secondes, et jamais tout à fait à la même hauteur */
  snd(n, x, z, vol, every = 0.07) {
    const t = this.u.t,
      l = (this.last = this.last || {});
    if (l[n] !== undefined && t - l[n] < every * R(0.8, 1.5) && t >= l[n]) return;
    l[n] = t;
    this.u.onShot && this.u.onShot(x, z, n, vol * R(0.75, 1.1), R(0.86, 1.14));
  }
  scream(x, z, p) {
    if (this.u.t < this.cry || !P(p)) return;
    this.cry = this.u.t + R(1.5, 4.2);
    // jamais deux fois la même voix de suite
    this.voice = ((this.voice || 0) + (P(0.5) ? 1 : 2)) % 3;
    this.u.onShot && this.u.onShot(x, z, 'scream' + (this.voice + 1), R(0.38, 0.58), R(0.88, 1.12));
  }
  /** part des plafonds tenue en ce moment : elle ne baisse qu'aux derniers crans de l'allègement automatique, sans rien rendre d'un coup */
  get part() {
    return Math.min(1, soin.k / this.k + 0.15);
  }
  /** 0 : mort à l'instant, tel qu'il est tombé ; 1 : en retrait, au ton du sol */
  recul(o) {
    return o.bas ? smooth((o.t - o.bas - RETRAIT) / 1.6) : 0;
  }
  /** teinte d'un mort : au-delà de -2, le nuanceur le fond dans le sol (soldieranim.js) ; de 0 à -1, c'est un furtif */
  teindre(st, o, l) {
    const u = this.recul(o);
    st.g = st.b2 = l;
    st.r = u > 0 ? -2 - u : l;
  }
  /**
   * Trop de corps ou de morceaux : ceux que la caméra ne voit pas partent tout de suite, du plus ancien au plus récent ; pour le reste, les plus
   * anciens s'enfoncent dans le sol en une seconde et demie.
   */
  room(L, max) {
    let n = -max,
      v = -this.vieux;
    for (const o of L)
      if (!o.end && !o.quick) {
        n++;
        if (o.bas && o.t - o.bas > RETRAIT) v++;
      }
    n = Math.max(n, v);
    if (n <= 0) return;
    for (let i = 0; i < L.length && n > 0; i++) {
      const o = L[i];
      if (o.end || o.quick || this.shown(o)) continue;
      o.end = 1;
      n--;
    }
    for (let i = 0; i < L.length && n > 0; i++) {
      const o = L[i];
      if (o.end || o.quick) continue;
      o.quick = 1;
      if (o.t < o.life) o.life = o.t;
      n--;
    }
  }
  /** plafond absolu, atteint quand tout meurt dans la même image : une fiche est reprise aussitôt, hors du champ d'abord, puis la plus enfoncée */
  evict(L) {
    let j = 0;
    for (let i = 0; i < L.length; i++) {
      if (L[i].end || !this.shown(L[i])) {
        j = i;
        break;
      }
      if (L[i].quick && !L[j].quick) j = i;
    }
    this.drop(L.splice(j, 1)[0]);
  }
  shown(o) {
    const u = this.u;
    if (!u.seen) return true;
    return o.p ? u.seen(o.p.x, o.p.y, o.p.z, 0.6) : u.seen(o.down ? o.fx1 : o.x, o.y0 + 0.2, o.down ? o.fz1 : o.z, 0.9);
  }
  /** fiche rendue à la réserve */
  drop(o) {
    if (o.creep) this.crawlers--;
    o.creep = 0;
    o.end = 1;
    o.pose = o.fx = o.cuts = null;
    (o.p ? this.oldB : this.oldL).push(o);
  }
  /** retire les fiches finies, sans créer de liste */
  sweep(L) {
    let n = 0;
    for (let i = 0; i < L.length; i++) {
      const o = L[i];
      if (o.end) this.drop(o);
      else L[n++] = o;
    }
    L.length = n;
  }
  /** nouveau corps ; o : { clip, rel cap de la poussée, push cap prévu du clip, mask, cuts, crawl durée de survie en rampant... } */
  body(e, S, k, pose, o) {
    const x = e.rx ?? e.x,
      z = e.rz ?? e.z,
      d = DEATHS[o.clip],
      yaw = o.yaw ?? e.ryaw ?? 0,
      rate = o.toss ? R(0.8, 1.14) : R(0.92, 1.1); // une salve ne lance pas deux hommes du même mouvement
    if (this.L.length >= this.max * 1.2) this.evict(this.L);
    const b = this.oldL.pop() || new Body();
    b.S = S;
    b.x = x;
    b.z = z;
    b.k = k;
    b.wide = e.an ? e.an.wide : 1;
    b.look = e.an ? e.an.look : 0;
    b.yaw = yaw;
    b.clip = o.clip;
    b.t0 = o.t0 || 0;
    b.rate = rate;
    b.hit = d ? (d.hit / DEATH_FPS - (o.t0 || 0)) / rate : 9;
    b.fade = 0.13;
    b.pose = pose;
    b.mask = o.mask || 0;
    b.cuts = o.cuts || [];
    b.fx = o.fx || [];
    b.stumps.length = 0;
    b.wet = o.wet ?? 0.75;
    b.sd = e.an ? e.an.sd : Math.floor(Math.random() * 60); // les plaies reçues debout restent en place
    b.char1 = o.char || 0;
    b.smoke = o.smoke || 0;
    b.fire = o.fire || 0;
    b.hot = o.hot || 0; // bords de coupe encore incandescents (laser)
    b.pool = o.pool || 0;
    b.shock = o.shock;
    b.crawl = o.crawl || 0;
    // soufflé par une grosse charge : au vol du clip s'ajoutent quelques cases dans le sens du coup, et de la hauteur
    b.toss = o.toss || 0;
    b.tossH = o.toss ? Math.min(0.75, (G * b.hit * b.hit) / 8) * R(0.45, 1) : 0;
    b.tx = b.tz = 0;
    b.life = (d ? b.hit : 0) + R(...RESTE.corps);
    b.gd = e.an?.gd || 1; // taille affichée de son vivant, perdue en tombant
    b.y0 = this.u.low(x, z);
    b.lim = 9; // recul permis avant une paroi, dans le sens (ux,uz)
    b.cr = -9;
    b.turn =
      b.t =
      b.base =
      b.hide =
      b.char =
      b.creep =
      b.curl =
      b.run =
      b.flat =
      b.drip =
      b.nx =
      b.nz =
      b.y1 =
      b.ux =
      b.uz =
      b.down =
      b.bas =
      b.end =
      b.quick =
        0;
    b.dive = b.frozen = b.row = b.gun = b.gone = b.speed = b.bend = b.ph = b.hop = b.dying = b.trail = b.fx1 = b.fz1 = 0;
    b.falls = b.hotAt = b.m = null;
    // la chute part dans le sens du coup : le soldat pivote de l'écart pendant les premiers dixièmes
    if (o.rel !== undefined) b.turn = wrap(o.rel - (o.push ?? 0));
    // il ne finit pas dans le socle d'une tour : on dévie un peu la chute
    const t0 = b.turn;
    for (const a of [0, 0.45, -0.45, 0.9, -0.9, 1.4, -1.4]) {
      b.turn = t0 + a;
      this.rest(b);
      if (!d || !this.tower(b.fx1, b.fz1, 0.62)) break;
    }
    this.L.push(b);
    return b;
  }
  /** tour à moins de r cases du point */
  tower(x, z, r) {
    for (const t of this.u.towers || []) if ((t.x - x) ** 2 + (t.z - z) ** 2 < r * r) return t;
    return null;
  }
  /** position finale du buste : hauteur et pente du sol à cet endroit ; une paroi (falaise, tunnel) arrête la chute à son pied */
  rest(b) {
    const d = CLIPS[b.clip].death || /die$|^curl$/.test(b.clip),
      h = this.u.low;
    b.lim = 9;
    if (!d) {
      b.y1 = b.y0;
      b.fx1 = b.x;
      b.fz1 = b.z;
      return;
    }
    const c = CLIPS[b.clip],
      yaw = b.yaw + b.turn,
      p = b.S.point(c.start + c.count - 1, 'torso', v.set(0, 1.2, 0), v2).multiplyScalar(b.k),
      cs = Math.cos(yaw),
      sn = Math.sin(yaw);
    let x = p.x * cs + p.z * sn,
      z = p.z * cs - p.x * sn;
    b.tx = b.tz = 0;
    if (b.toss) {
      const a = yaw + c.death.dir;
      x += b.tx = Math.sin(a) * b.toss;
      z += b.tz = Math.cos(a) * b.toss;
    }
    const l = Math.hypot(x, z);
    if (l > 0.05) {
      const ux = (b.ux = x / l),
        uz = (b.uz = z / l),
        at = q => h(b.x + ux * q, b.z + uz * q);
      for (let q = 0.1; q < l + 0.25; q += 0.1)
        // le sol monte de plus de 0,3 case sur 0,3 case : le corps est retenu juste avant
        if (at(q) - at(Math.max(0, q - 0.3)) > 0.3) {
          b.lim = Math.max(0, q - 0.3);
          x = ux * Math.min(l, b.lim);
          z = uz * Math.min(l, b.lim);
          break;
        }
      // sur un pont : le garde-corps retient celui qui finirait contre lui ; projeté plus loin, il passe par-dessus et tombe à l'eau
      if (b.lim === 9 && onBridge(this.b.map, b.x, b.z)) {
        const s0 = rail.lat,
          s1 = s0 + x * rail.nx + z * rail.nz,
          m = Math.max(0.5, Math.abs(s0));
        if (Math.abs(s1) > m && Math.abs(s1) < 0.94) {
          b.lim = Math.max(0, (l * (Math.sign(s1) * m - s0)) / (s1 - s0));
          x = ux * b.lim;
          z = uz * b.lim;
        }
      }
    }
    b.fx1 = b.x + x;
    b.fz1 = b.z + z;
    b.y1 = h(b.fx1, b.fz1);
    b.nx = b.nz = 0;
    if (b.y1 < SURF && this.b.wet(b.fx1, b.fz1)) return void (b.y1 = SURF - 0.04); // il frappe la surface, puis coule (land)
    const m = this.b.map;
    if (m && m.deck(b.fx1, b.fz1) !== null) return; // à plat sur un pont, même au ras du bord
    const e = 0.16;
    b.nx = clamp((h(b.fx1 - e, b.fz1) - h(b.fx1 + e, b.fz1)) / (2 * e), -0.6, 0.6);
    b.nz = clamp((h(b.fx1, b.fz1 - e) - h(b.fx1, b.fz1 + e)) / (2 * e), -0.6, 0.6);
  }
  /** morceau arraché du corps b dans sa pose actuelle (M : matrice du corps, row : ligne de la pose) */
  piece(b, name, row, vx, vy, vz, spin = 9) {
    const C = CUT[name],
      S = b.S,
      r = S.restPivots;
    if (P(1 - this.k) && this.bits.length > this.maxBits * 0.5) return;
    const c = v3.set(0, 0, 0);
    let n1 = 0;
    for (const n of C.bones)
      if (r.mid[n] && !(b.mask & BIT[n])) {
        c.add(S.point(row, n, r.mid[n], v));
        n1++;
      }
    if (!n1) return;
    c.divideScalar(n1);
    if (this.bits.length >= this.maxBits * 1.2) this.evict(this.bits);
    const o = this.oldB.pop() || new Bit();
    o.S = S;
    o.row = row;
    o.c.copy(c);
    o.p.copy(c).applyMatrix4(M);
    o.v.set(vx, vy, vz);
    o.q.setFromRotationMatrix(M2.extractRotation(M));
    o.ax.set(R(-1, 1), R(-1, 1), R(-1, 1)).normalize();
    o.w = R(0.5, 1) * spin;
    o.k = b.k;
    o.r = C.r * b.k;
    o.mask = (ALL & ~C.bits) | (b.mask & C.bits) | (b.look & TONES) | (C.bits & BIT.torso ? b.look & ~TONES : 0);
    o.long = null;
    o.round = name === 'head';
    o.gun = name === 'gun';
    o.life = R(...RESTE.membre);
    o.char = b.char1;
    o.wet = b.wet;
    o.sd = b.sd;
    o.t = o.bas = o.sunk = o.drip = o.down = o.flat = o.still = o.end = o.quick = o.low = o.rest = o.tick = o.bx = o.bz = 0;
    o.gy = undefined;
    o.m = null;
    if (C.end && r[C.end[1]]) {
      const a = C.from ? S.point(row, C.from[0], r[C.from[1]], v) : S.point(row, C.bones[0], r[C.at], v);
      o.long = S.point(row, C.end[0], r[C.end[1]], o.axe).sub(a).normalize();
    }
    this.bits.push(o);
    return o;
  }
  /** débris lancé depuis un point ; sp : vitesse, up : élan vers le haut */
  chuck(kind, x, y, z, dx, dz, sp, up, b) {
    const a = R(0, 6.28),
      s = R(0.15, 1) * sp,
      t = R(0, 0.75) * sp;
    if (!this.b.bat) return;
    this.junk.add(
      kind,
      x,
      y,
      z,
      Math.cos(a) * s + dx * t,
      R(0.45, 1) * up,
      Math.sin(a) * s + dz * t,
      (b ? b.k : 0.28) * R(0.9, 1.25),
      this.u.cloth,
      b ? b.char1 : 0
    );
  }
  /** chair projetée : n lambeaux, au moins un quand tout explode à la fois */
  gibs(T, y, n, sp, up, b) {
    const { x, z, dx, dz } = T;
    for (let i = Math.max(1, this.b.n(n)); i > 0; i--)
      this.chuck(pick(['meat1', 'meat1', 'meat2', 'meat2', 'bone', 'rib', 'gut']), x, y + R(-0.05, 0.05), z, dx, dz, sp, up, b);
  }

  // ---------------------------------------------------------------- choix de la mort
  /** e : ennemi ; ev : évènement 'kill' ; S : maillage du type ; k : échelle ; pose : dernière pose affichée ; kneel : il était à genoux */
  kill(e, ev, S, k, pose, kneel) {
    const x = e.rx ?? e.x,
      z = e.rz ?? e.z,
      y = this.u.low(x, z),
      B = this.b,
      gore = this.u.gore && !!B.bat,
      yaw = e.ryaw ?? 0;
    let { dx, dz } = ev;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const rel = wrap(Math.atan2(dx, dz) - yaw),
      ar = Math.abs(rel),
      side = ar < 0.87 ? 'F' : ar > 2.27 ? 'B' : rel > 0 ? 'L' : 'R',
      fb = ar < Math.PI / 2 ? 'F' : 'B',
      w = ev.w,
      pow = ev.pow || 0,
      run = e.type === 'eclaireur' || e.type === 'commando' || (e.an && /run|duck|jog/.test(e.an.base)),
      T = { x, z, y, dx, dz, rel, side, fb, gore, run, e, S, k, pose, pow, near: ev.near || 0, w, chest: y + 1.25 * k };
    if (ev.dt === 'fire') return this.burnt(T);
    if (ev.dt === 'energy') return this.fried(T);
    if (w === 'sniper') return this.sniped(T);
    if (w === 'rail') return this.railed(T);
    if (w === 'minigun' || w === 'gatling' || w === 'a10' || (w === 'ac130' && pow < 2.4 && T.near < 0.9)) return this.shredded(T, kneel);
    if (BLASTS.test(w) || ev.dt === 'he') {
      // coup au but d'un obus plein ou d'un missile antichar : `near` vaut 0 mais c'est le centre
      if (ev.dt === 'ap' && !T.near) T.near = 0.85;
      return this.blasted(T);
    }
    return this.shot(T, kneel);
  }
  hitSound(T, vol = 0.42) {
    this.snd(T.gore ? 'impact_flesh' : 'impact_dirt', T.x, T.z, vol);
  }
  /** durée de survie d'un mourant qui rampe ; peu à la fois, sinon la scène grouille */
  survive(p) {
    return this.u.gore && this.crawlers < 9 * this.k && P(p) ? R(2, 4) : 0;
  }
  /** mitrailleuse lourde de 12,7 : membres arrachés une fois sur trois */
  shot(T, kneel) {
    const { x, z, dx, dz, rel, side, gore, chest, k } = T,
      B = this.b,
      heavy = T.w === 'mg';
    let clip,
      t0 = 0;
    const crawl = kneel ? 0 : this.survive(0.1);
    if (kneel) {
      clip = 'knee1';
      t0 = 0.75;
    } else if (crawl) clip = pick(['fwd1', 'fwd2', 'fwd3']);
    else if (P(0.13)) clip = pick(['knee1', 'knee2']);
    else if (T.run && side === 'F') clip = P(0.7) ? 'mow1' : 'fwd1';
    else if (side !== 'F' && P(0.24)) clip = pick(['spinL', 'spinR']);
    else if (P(0.12)) clip = pick(['drop1', 'drop2']);
    else if (heavy && P(0.2)) clip = 'riddle' + T.fb;
    else clip = { F: pick(['fwd1', 'fwd2', 'fwd3', 'mow1']), B: pick(['back1', 'back2', 'back3']), L: 'left1', R: 'right1' }[side];
    const cuts = [];
    let head = 0;
    if (gore && heavy) {
      if (P(0.34)) cuts.push({ t: R(0, 0.08), n: pick(['foreL', 'foreR', 'armL', 'armR', 'shinL', 'shinR']), v: 1.3, up: 0.9 });
      else if (!crawl && P(0.1)) head = 1;
    } else if (gore && P(0.07)) cuts.push({ t: 0.05, n: pick(['foreL', 'foreR', 'armL', 'armR']) });
    const free = /knee|drop/.test(clip) || crawl;
    const b = this.body(T.e, T.S, k, T.pose, {
      clip,
      t0,
      rel: free ? undefined : rel,
      push: /spin/.test(clip) ? Math.PI : PUSH[/riddle/.test(clip) ? T.fb : side],
      cuts,
      mask: head ? BIT.head : 0,
      crawl,
      wet: R(0.6, 0.9),
      pool: gore ? R(0.17, 0.27) : 0,
      fx: gore && P(0.5) ? [{ t: 0.12, f: b => B.burst(x + dx * 0.05, chest - 0.1, z + dz * 0.05, dx, dz, 0.7) }] : []
    });
    if (head) this.popHead(T, b);
    if (gore) {
      B.burst(x, chest, z, dx, dz, heavy ? 1.7 : 1.15);
      if (heavy) B.cloud(x, chest, z, dx, dz, R(0.24, 0.34), 0.6);
      B.splat(x, z, dx, dz, R(0.36, 0.54), { c: heavy && P(0.4) ? LONG : undefined });
      if (P(0.5)) B.splat(x, z, dx, dz, R(0.24, 0.36));
      if (heavy && P(0.4)) B.chunks(x, chest, z, 1.5, 1.3, dx, dz, 0.7);
    } else this.dust(T);
    this.hitSound(T);
    this.scream(x, z, crawl ? 0.4 : 0.1);
  }
  dust(T, s = 0.2) {
    this.u.fx.puff && this.u.fx.puff(T.x + T.dx * 0.06, T.chest - 0.08, T.z + T.dz * 0.06, s, 0.42, 0.42, 0.55, 0.15);
  }
  /** la tête éclate : casque qui saute, esquilles, brume */
  popHead(T, b) {
    const { x, z, dx, dz, k, y } = T,
      B = this.b,
      h = y + 1.66 * k;
    b.stumps.push({ n: 'torso', p: 'head', t: 0 });
    B.cloud(x + dx * 0.05, h, z + dz * 0.05, dx, dz, R(0.32, 0.42), 0.85);
    B.burst(x, h, z, dx, dz, 1.6, 0);
    this.junk.add('helmet', x, h + 0.02, z, dx * R(0.8, 2), R(1.4, 2.4), dz * R(0.8, 2), k * 1.1, this.u.cloth);
    for (let i = 0; i < 2; i++) this.chuck('bone', x, h, z, dx, dz, 1.6, 1.6, b);
    this.chuck('meat1', x, h, z, dx, dz, 1.5, 1.4, b);
    B.splat(x + dx * 0.06, z + dz * 0.06, dx, dz, R(0.44, 0.6), { c: LONG });
    this.snd('gore', x, z, 0.5, 0.12);
  }
  /** cadence folle (minigun, Phalanx, GAU-8, 25 mm) : haché debout, membres et buste arrachés, brume rouge */
  shredded(T, kneel) {
    const { x, z, dx, dz, rel, fb, gore, chest, k, w } = T,
      B = this.b,
      big = w === 'a10' || w === 'ac130',
      cuts = [],
      fx = [];
    const stand = !kneel && !big && P(0.68),
      hurl = !kneel && !stand && !big && P(0.55), // pris en pleine gerbe : jeté en arrière
      clip = kneel
        ? 'knee1'
        : stand
          ? 'riddle' + fb
          : big || hurl
            ? 'blow' + fb + pick(hurl ? [1, 4, 4] : [1, 2, 4, 5])
            : fb === 'F'
              ? pick(['fwd1', 'fwd3', 'mow1'])
              : pick(['back1', 'back2', 'back3']);
    let head = 0;
    if (gore) {
      if (big && P(0.42)) return this.pulverize(T, 1.1);
      // coupé en deux par la rafale : le buste part, les jambes finissent de tomber
      const half = P(big ? 0.5 : 0.3),
        n = big ? pick([3, 3, 4]) : pick([2, 2, 3, 3, 4]);
      head = !half && P(0.3) ? 1 : 0;
      const L = shuffle([...LIMBS]);
      for (let i = 0; i < L.length && cuts.length < n; i++) {
        const s = L[i].slice(-1),
          up = /^(arm|fore)/.test(L[i]);
        if (cuts.some(c => c.n.slice(-1) === s && /^(arm|fore)/.test(c.n) === up)) continue;
        // les jambes ne partent qu'une fois le corps en train de tomber
        cuts.push({ t: stand ? (up ? R(0.06, 0.5) : R(0.45, 0.72)) : R(0, 0.12), n: L[i], v: 1.4, up: 1 });
      }
      if (half) cuts.push({ t: stand ? R(0.5, 0.72) : 0.05, n: 'upper', v: 0.7, up: 0.6 });
      cuts.sort((a, b) => a.t - b.t);
      const m = stand ? 7 : 3;
      for (let i = 0; i < m; i++)
        fx.push({
          t: i * (stand ? 0.1 : 0.07) + R(0, 0.04),
          f: b => {
            this.at(b, b.mask & BIT.torso ? 'pelvis' : 'torso', v.set(R(-0.15, 0.15), b.mask & BIT.torso ? 1 : R(1.05, 1.5), 0), v2);
            const X = v2.x,
              Y = v2.y,
              Z = v2.z;
            B.burst(X, Y, Z, dx, dz, big ? 2 : R(0.9, 1.5), 0.6);
            if (i % 2 === 0) B.cloud(X, Y, Z, dx, dz, R(0.24, 0.36), 0.7);
            if (P(0.55)) this.chuck(pick(['meat1', 'meat2', 'bone', 'pack']), X, Y, Z, dx, dz, 1.6, 1.5, b);
            if (P(0.45)) B.splat(X, Z, dx, dz, R(0.3, 0.5), { c: P(0.5) ? LONG : undefined });
            if (i % 2) this.snd('impact_flesh', x, z, 0.35);
          }
        });
      B.burst(x, chest, z, dx, dz, big ? 3 : 2.1, 1);
      B.cloud(x, chest, z, dx, dz, big ? 0.62 : R(0.38, 0.5), 0.85);
      B.splat(x, z, dx, dz, R(0.6, 0.85), { c: P(0.5) ? LONG : undefined });
      B.splat(x + dx * 0.25, z + dz * 0.25, dx, dz, R(0.4, 0.62), { wait: 0.3 });
      B.stain({ x: x + dx * 0.1, z: z + dz * 0.1, s: R(0.24, 0.36), c: ROUND, wait: 0.2 });
      B.chunks(x, chest, z, big ? 5 : 2.5, 2, dx, dz);
      this.snd('gore', x, z, 0.5, 0.12);
    } else {
      this.dust(T, 0.26);
      if (stand) for (let i = 1; i < 5; i++) fx.push({ t: i * 0.12, f: () => this.dust(T, 0.2) });
    }
    const b = this.body(T.e, T.S, k, T.pose, {
      clip,
      t0: kneel ? 0.75 : 0,
      rel: kneel ? undefined : rel,
      push: PUSH[fb],
      cuts,
      mask: head ? BIT.head : 0,
      wet: R(0.85, 1),
      pool: gore ? R(0.28, 0.4) : 0,
      fx
    });
    if (head) this.popHead(T, b);
    this.hitSound(T, 0.5);
    this.scream(x, z, stand ? 0.1 : 0.03);
  }
  /** calibre .50 de tireur d'élite : la tête ou tout le haut du corps éclate */
  sniped(T) {
    const { x, z, dx, dz, rel, side, fb, gore, chest, k } = T,
      B = this.b;
    if (!gore) {
      this.body(T.e, T.S, k, T.pose, {
        clip: { F: pick(['fwd1', 'fwd3']), B: pick(['back1', 'back3']), L: 'left1', R: 'right1' }[side],
        rel,
        push: PUSH[side],
        pool: 0
      });
      this.dust(T, 0.28);
      return this.hitSound(T, 0.5);
    }
    const q = Math.random(),
      m = q < 0.46 ? 'head' : q < 0.72 ? 'bust' : q < 0.88 ? 'arm' : 'hole';
    let b;
    if (m === 'head') {
      b = this.body(T.e, T.S, k, T.pose, { clip: side === 'F' ? 'drop2' : 'drop1', mask: BIT.head, wet: 0.85, pool: R(0.26, 0.36) });
      this.popHead(T, b);
      B.splat(x, z, dx, dz, R(0.8, 1.05), { c: LONG });
    } else if (m === 'bust') {
      // il ne reste debout que les jambes ; bras, casque et côtes volent dans l'axe du tir
      b = this.body(T.e, T.S, k, T.pose, {
        clip: side === 'F' ? 'drop2' : pick(['drop1', 'knee1']),
        cuts: ['armL', 'armR', P(0.6) ? 'head' : ''].filter(n => n).map(n => ({ t: 0, n, v: 1.9, up: 0.9, dx, dz })),
        wet: 1,
        pool: R(0.3, 0.4)
      });
      b.gone = CUT.upper.bits;
      b.stumps.push({ n: 'pelvis', p: 'torso', t: 0 });
      B.burst(x, chest, z, dx, dz, 3.6, 1);
      B.cloud(x + dx * 0.08, chest, z + dz * 0.08, dx, dz, 0.62, 0.95);
      for (const n of ['rib', 'rib', 'gut', 'meat2', 'meat1', 'helmet', 'pack']) if (P(0.8)) this.chuck(n, x, chest, z, dx, dz, 1.9, 1.7, b);
      B.splat(x, z, dx, dz, R(1.0, 1.25), { c: LONG });
      B.splat(x, z, dx, dz, R(0.6, 0.8));
      B.chunks(x, chest, z, 6, 1.8, dx, dz, 0.8);
      this.snd('gore', x, z, 0.65, 0.12);
    } else if (m === 'arm') {
      const s = pick(['L', 'R']);
      b = this.body(T.e, T.S, k, T.pose, {
        clip: 'spin' + s,
        rel,
        push: Math.PI,
        cuts: [{ t: 0, n: 'arm' + s, v: 2.2, up: 1.4, dx, dz }],
        wet: 0.9,
        pool: R(0.26, 0.36)
      });
    } else b = this.body(T.e, T.S, k, T.pose, { clip: 'blow' + fb + pick([1, 4]), rel, push: PUSH[fb], wet: 1, pool: R(0.26, 0.36) });
    if (m === 'arm' || m === 'hole') {
      B.burst(x, chest, z, dx, dz, 2.8, 1);
      B.cloud(x, chest, z, dx, dz, 0.42, 0.85);
      B.splat(x + dx * 0.1, z + dz * 0.1, dx, dz, R(0.85, 1.05), { c: LONG });
      this.gibs(T, chest, 2, 1.7, 1.5, b);
      this.snd('gore', x, z, 0.5, 0.12);
    }
    B.splat(x, z, dx, dz, R(0.5, 0.66));
    B.chunks(x, chest, z, 2, 1.6, dx, dz, 0.5);
    this.hitSound(T, 0.5);
  }
  /** projectile hypervéloce : coupé en deux à la taille, tout ce qui se trouve sur la ligne */
  railed(T) {
    const { x, z, dx, dz, rel, fb, side, gore, k, y, chest } = T,
      B = this.b;
    if (!gore) {
      this.body(T.e, T.S, k, T.pose, { clip: 'blow' + fb + 1, rel, push: PUSH[fb], pool: 0 });
      this.dust(T, 0.34);
      return this.hitSound(T, 0.5);
    }
    const waist = y + 1.05 * k,
      arm = P(0.6) ? [{ t: 0, n: pick(['armL', 'armR', 'foreL', 'foreR']), v: 2.2, up: 1.4, dx, dz }] : [];
    const b = this.body(T.e, T.S, k, T.pose, {
      clip: 'blow' + fb + pick([1, 2, 5]),
      rel,
      push: PUSH[fb],
      mask: LOWER,
      cuts: arm,
      wet: 1,
      pool: R(0.28, 0.38)
    });
    b.stumps.push({ n: 'torso', p: 'torso', t: 0 });
    const c = this.body(T.e, T.S, k, T.pose, {
      clip: side === 'F' ? 'drop2' : pick(['drop1', 'knee1']),
      mask: UPPER,
      cuts: P(0.3) ? [{ t: 0.1, n: pick(['shinL', 'shinR']) }] : [],
      wet: 1,
      pool: R(0.24, 0.34)
    });
    c.look &= TONES;
    c.stumps.push({ n: 'pelvis', p: 'torso', t: 0 });
    B.burst(x, waist, z, dx, dz, 4, 1.2);
    B.burst(x, chest, z, dx, dz, 2, 0);
    // le sang part en traînée le long de la trajectoire
    for (let i = 0; i < 3; i++) B.cloud(x + dx * i * 0.3, waist, z + dz * i * 0.3, dx, dz, 0.5 - i * 0.08, 0.85);
    B.splat(x, z, dx, dz, R(1.15, 1.45), { c: LONG });
    B.splat(x + dx * 0.4, z + dz * 0.4, dx, dz, R(0.7, 0.95), { c: LONG });
    B.splat(x, z, dx, dz, R(0.6, 0.8));
    B.stain({ x, z, s: R(0.32, 0.42), c: ROUND, wait: 0.12 });
    for (const n of ['gut', 'gut', 'rib', 'meat2']) if (P(0.75)) this.chuck(n, x, waist, z, dx, dz, 1.9, 1.3, b);
    B.chunks(x, waist, z, 6, 2, dx, dz, 0.7);
    this.snd('gore', x, z, 0.7, 0.1);
    this.hitSound(T, 0.5);
  }
  /** au centre d'une grosse explosion il ne reste qu'une pluie de morceaux : membres, buste, casque, botte, arme */
  pulverize(T, m) {
    const { x, z, dx, dz, k, y, chest, S } = T,
      B = this.b,
      sq = Math.sqrt(m),
      full = this.bits.length / this.maxBits,
      b = { S, k, mask: 0, look: T.e.an ? T.e.an.look : 0, char1: R(0.1, 0.45), wet: 1, sd: Math.floor(Math.random() * 60) },
      row = T.pose.c;
    M.compose(v.set(x, y, z), q.setFromAxisAngle(UP, T.e.ryaw || 0), s3.setScalar(k));
    let L = [P(0.6) ? 'legL' : 'shinL', P(0.6) ? 'legR' : 'shinR', P(0.7) ? 'armL' : 'foreL', P(0.7) ? 'armR' : 'foreR'];
    if (P(0.5)) L.push('head');
    L.push(P(0.45) ? 'upper' : P(0.6) ? 'trunk' : 'seat');
    // beaucoup de morts à la fois : moins de membres par corps, davantage de lambeaux
    if (full > 0.55) L = shuffle(L).slice(0, full > 0.95 ? 2 : 4);
    if (L.includes('upper')) {
      L = ['upper', ...L.filter(n => /^(leg|shin)/.test(n))];
      if (P(0.6)) b.mask |= CUT[pick(['armL', 'armR', 'foreL', 'foreR'])].bits;
      if (P(0.35)) b.mask |= BIT.head;
    }
    if (P(0.75)) L.push('gun');
    for (const n of L) {
      const a = R(0, 6.28),
        s = R(0.3, 1.15) * (n === 'upper' || n === 'trunk' || n === 'seat' ? 0.75 : 1),
        t = R(0.3, 1.7);
      this.piece(
        b,
        n,
        row,
        (Math.cos(a) * s + dx * t) * sq,
        R(1.5, 3.4) * sq * (n === 'upper' || n === 'trunk' ? 0.85 : 1),
        (Math.sin(a) * s + dz * t) * sq,
        n === 'head' ? 13 : 16
      );
    }
    for (const n of ['helmet', 'boot', 'rib', 'gut', 'meat1', 'meat2', 'meat2', 'bone', 'pack'])
      if (P(full > 0.8 ? 0.8 : 0.62)) this.chuck(n, x, chest, z, dx, dz, 1.9 * sq, 2.9 * sq, b);
    B.burst(x, chest, z, dx, dz, 3.4, 1);
    B.cloud(x, chest + 0.05, z, dx, dz, 0.55 + 0.12 * m, 0.95);
    B.chunks(x, chest, z, 7, 2.6 * sq, dx, dz, 1.2);
    // étoile de sang : une grande gerbe dans le sens du souffle, d'autres au hasard
    B.stain({ x, z, dx, dz, s: R(0.42, 0.58), c: ROUND, wait: 0.05 });
    B.splat(x, z, dx, dz, R(0.75, 1.05) * Math.min(1.25, sq), { c: P(0.5) ? LONG : undefined });
    for (let i = 0; i < 2; i++) {
      const a = R(0, 6.28);
      B.splat(x, z, Math.cos(a), Math.sin(a), R(0.4, 0.75), { wait: R(0.1, 0.4) });
    }
    this.shower(x, z, 0.9 + 0.35 * m, 12);
    this.snd('gore', x, z, 0.75, 0.1);
  }
  /** pluie de sang qui retombe une seconde plus tard ; plusieurs morts au même endroit : une seule averse, plus dense */
  shower(x, z, r, n) {
    for (const q of this.rains)
      if (q.t > 0.25 && Math.hypot(q.x - x, q.z - z) < r) {
        q.n = Math.min(60, q.n + n * 0.6);
        q.r = Math.max(q.r, r);
        return;
      }
    if (this.rains.length < 12) this.rains.push({ t: R(0.45, 0.7), n, x, z, r });
  }
  /** explosions : au centre le corps est mis en pièces, au bord il est projeté et amputé */
  blasted(T) {
    const { x, z, dx, dz, rel, fb, gore, k, w, near, pow, chest } = T,
      B = this.b,
      m = MIGHT[w] || 1,
      f = (near * 0.7 + (Math.min(1.5, pow) / 1.5) * 0.3) * (0.72 + 0.28 * m),
      full = this.bits.length / this.maxBits,
      cuts = [];
    let lvl = f > 0.8 && gore ? 4 : f > 0.56 ? 3 : f > 0.33 ? 2 : 1;
    // au centre, une partie seulement est mise en pièces : les autres s'envolent, mutilés mais entiers, et jonchent le terrain. Plus il y a déjà de
    // morceaux par terre, plus on garde de corps : sinon les premiers membres s'effaceraient avant la fin de la salve
    if (lvl === 4) {
      if (P((m > 2 ? 0.85 : 0.6) - 0.5 * Math.min(1, full))) return this.pulverize(T, m);
      lvl = 3;
    }
    let crawl = 0;
    if (gore) {
      const mine = w === 'mine',
        o = { t: 0, v: 0.8 + 0.25 * lvl, up: 0.6 + 0.2 * lvl };
      if (mine) {
        // le pied qui a déclenché la mine, souvent l'autre jambe avec
        const s = pick(['L', 'R']),
          s2 = s === 'L' ? 'R' : 'L';
        cuts.push({ ...o, n: (P(0.5) ? 'leg' : 'shin') + s });
        if (P(0.65)) cuts.push({ ...o, n: (P(0.35) ? 'leg' : 'shin') + s2 });
        if (lvl === 3 && P(0.5)) cuts.push({ ...o, n: 'fore' + s });
        crawl = this.survive(0.5);
      } else {
        const n = lvl === 3 ? pick([2, 2, 3, 4]) : lvl === 2 ? pick([1, 1, 2, 3]) : P(0.65) ? 1 : 0,
          L = shuffle([...LIMBS]);
        for (let i = 0; i < L.length && cuts.length < n; i++) {
          const up = /^(arm|fore)/.test(L[i]);
          if (cuts.some(c => c.n.slice(-1) === L[i].slice(-1) && /^(arm|fore)/.test(c.n) === up)) continue;
          cuts.push({ ...o, n: L[i] });
        }
        if (lvl > 1 && P(lvl === 3 ? 0.4 : 0.12)) cuts.push({ ...o, n: 'head' });
        else if (lvl < 3 && cuts.every(c => !/arm/.test(c.n))) crawl = this.survive(lvl === 1 ? 0.45 : 0.25);
      }
    }
    // coupé en deux une fois sur trois près du centre
    const half = gore && lvl === 3 && !crawl && P(0.36);
    const clip =
        'blow' +
        (crawl ? 'F' : fb) +
        (crawl
          ? pick([1, 4])
          : pick(
              [
                [1, 4],
                [2, 5, 1],
                [3, 2, 5, 3, 2, 5, 4]
              ][lvl - 1]
            )),
      o = {
        rel: rel + R(-0.25, 0.25) * (lvl === 3 ? 1.8 : 1),
        push: PUSH[crawl ? 'F' : fb],
        wet: [0.62, 0.85, 1][lvl - 1],
        char: R(0.15, 0.45) * near,
        pool: gore ? 0.18 + lvl * 0.05 : 0,
        smoke: lvl > 1 && P(0.4) ? BRULE : 0,
        toss: crawl ? 0 : lvl === 3 ? R(0.25, 1.05) * Math.sqrt(m) : lvl === 2 && P(0.6) ? R(0.1, 0.5) * m : 0,
        crawl
      };
    if (half) {
      this.body(T.e, T.S, k, T.pose, { ...o, clip, mask: LOWER, cuts: cuts.filter(c => !/^(leg|shin)/.test(c.n)) }).stumps.push({
        n: 'torso',
        p: 'torso',
        t: 0
      });
      const c = this.body(T.e, T.S, k, T.pose, {
        ...o,
        toss: o.toss * 0.4,
        rel: rel + R(-1.2, 1.2),
        clip: 'blow' + (fb === 'F' ? 'B2' : 'F2'),
        push: PUSH[fb === 'F' ? 'B' : 'F'],
        mask: UPPER,
        cuts: P(0.5) ? [{ t: 0, n: pick(['legL', 'legR', 'shinL', 'shinR']), v: 1, up: 1 }] : []
      });
      c.look &= TONES;
      c.stumps.push({ n: 'pelvis', p: 'torso', t: 0 });
      for (const n of ['gut', 'gut', 'rib']) if (P(0.7)) this.chuck(n, x, chest, z, dx, dz, 1.4, 2, c);
    } else this.body(T.e, T.S, k, T.pose, { ...o, clip, cuts });
    if (gore) {
      B.burst(x, chest, z, dx, dz, 1.4 + lvl * 0.8, 0.8);
      B.cloud(x, chest, z, dx, dz, 0.24 + lvl * 0.1, 0.8);
      if (lvl > 1) {
        const a = R(0, 6.28);
        B.burst(x, chest, z, Math.cos(a), Math.sin(a), lvl * 0.7, 0);
        B.stain({ x, z, dx: Math.cos(a), dz: Math.sin(a), s: 0.22 + lvl * 0.1, c: ROUND, wait: 0.1 });
        this.gibs(T, chest, lvl * 1.3, 1.5, 2.1);
        if (P(0.45)) this.chuck('helmet', x, chest + 0.1, z, dx, dz, 1.6, 2.6);
        if (cuts.some(c => /shin|leg/.test(c.n)) && P(0.4)) this.chuck('boot', x, chest - 0.2, z, dx, dz, 1.5, 2.4);
        if (m > 1.3) this.shower(x, z, 0.8 + 0.3 * m, 6);
      }
      B.splat(x, z, dx, dz, R(0.42, 0.58) + lvl * 0.13);
      B.chunks(x, chest, z, [2, 4, 7][lvl - 1], 1.2 + lvl * 0.6, dx, dz, 0.7 + lvl * 0.25);
      this.snd('gore', x, z, 0.35 + lvl * 0.13, 0.12);
    } else this.dust(T, 0.3);
    if (lvl < 3) this.scream(x, z, crawl ? 0.5 : 0.1);
  }
  /** laser : tranché net et cautérisé ; micro-ondes : raidi, secoué, tombe d'une pièce, fumant ; pas de sang */
  fried(T) {
    const { x, z, dx, dz, k, chest, rel, fb, gore } = T,
      laser = T.w === 'laser',
      F = this.u.fx,
      cut = laser && gore && P(0.72),
      half = cut && P(0.5),
      o = { wet: 0, char: laser ? (cut ? R(0.24, 0.4) : R(0.7, 0.9)) : R(0.45, 0.7), smoke: BRULE, hot: cut ? 1.8 : 0 };
    if (half) {
      const b = this.body(T.e, T.S, k, T.pose, { ...o, clip: fb === 'F' ? 'drop2' : 'drop1', mask: LOWER });
      b.hotAt = ['torso', 'torso'];
      const c = this.body(T.e, T.S, k, T.pose, { ...o, clip: 'knee1', mask: UPPER, smoke: 0 });
      c.look &= TONES;
      c.hotAt = ['pelvis', 'torso'];
    } else if (cut) {
      const n = pick(['armL', 'armR', 'legL', 'legR', 'head', 'foreL', 'foreR']),
        b = this.body(T.e, T.S, k, T.pose, {
          ...o,
          clip: /leg/.test(n) ? (fb === 'F' ? 'fwd1' : 'back1') : pick(['shock1', 'drop1', 'knee1']),
          rel: /leg/.test(n) ? rel : undefined,
          push: PUSH[fb],
          cuts: [{ t: 0.02, n, v: 0.35, up: 0.35, dry: 1 }]
        });
      b.hotAt = [CUT[n].own, CUT[n].at];
    } else
      this.body(T.e, T.S, k, T.pose, {
        ...o,
        clip: P(0.8) ? pick(['shock1', 'shock2']) : pick(['knee1', 'drop1']),
        fire: laser && P(0.6) ? BRULE : 0,
        shock: laser ? undefined : 0.9
      });
    if (F.puff) for (let i = 0; i < 3; i++) F.puff(x + dx * 0.05, chest + R(-0.1, 0.1), z + dz * 0.05, R(0.18, 0.3), 0.3, 0.4, 0.9, 0.4);
    this.scream(x, z, 0.2);
  }
  /**
   * Torche humaine : court en se débattant, s'écroule, se tord et reste carbonisé, sans sang. Flammes et fumée tiennent dans ses deux premières
   * secondes (voir BRULE) : ensuite la route appartient aux suivants.
   */
  burnt(T) {
    const { x, z, k, S } = T,
      go = P(0.8) ? R(0.6, 1.2) : 0,
      b = this.body(T.e, S, k, T.pose, {
        clip: go ? 'burn' : 'burnfall',
        wet: 0,
        char: 0.95,
        fire: BRULE,
        smoke: BRULE
      });
    b.curl = P(0.8) ? R(0.7, 1.6) : 0;
    if (go) {
      b.run = go;
      b.speed = 2.7;
      b.bend = R(-1.6, 1.6);
      b.ph = Math.random() * 3;
      b.gun = 1; // l'arme tombe
    }
    this.scream(x, z, 0.4);
  }
  /** équipage ou passagers qui sautent d'un véhicule détruit, souvent en feu ; purement visuel */
  bail(S, x, z, { n = 2, dx = 0, dz = 0, fire = false } = {}) {
    const gore = this.u.gore && !!this.b.bat,
      a0 = dx || dz ? Math.atan2(dx, dz) : R(0, 6.28);
    n = Math.min(n, Math.max(1, Math.round(10 * this.k)));
    for (let i = 0; i < n; i++) {
      // ils partent en éventail ; l'arrière d'abord quand un sens est donné
      const a = a0 + (n > 1 ? (i / (n - 1) - 0.5) * (dx || dz ? 2.4 : 5.4) : 0) + R(-0.3, 0.3),
        k = this.u.size('soldat', Math.random()),
        lit = !!fire && P(0.7),
        e = { rx: x + Math.sin(a) * 0.2, rz: z + Math.cos(a) * 0.2, ryaw: a, an: this.u.guise('soldat', Math.random()) },
        clip = lit ? 'burn' : P(0.4) ? 'duck' : 'run',
        go = lit ? R(0.6, 1.2) : R(0.6, 1.6),
        crawl = lit ? 0 : this.survive(0.45),
        b = this.body(e, S, k, null, {
          clip,
          wet: lit ? 0 : R(0.5, 0.9),
          char: lit ? 0.95 : R(0.1, 0.4),
          fire: lit ? BRULE : 0,
          smoke: lit || P(0.5) ? BRULE : 0,
          pool: gore && !lit ? R(0.17, 0.26) : 0,
          crawl
        });
      b.t = -i * R(0.1, 0.22);
      b.run = go;
      b.speed = lit ? 2.7 : R(3.2, 4.1);
      b.bend = R(-0.8, 0.8);
      b.ph = Math.random() * 2;
      b.hop = R(0.16, 0.3);
      b.falls = crawl ? ['fwd1', 'fwd3'] : ['mow1', 'fwd1', 'fwd2', 'fwd3', 'knee1'];
      if (lit) {
        b.gun = 1;
        b.curl = P(0.8) ? R(0.7, 1.6) : 0;
      }
    }
    this.scream(x, z, fire ? 0.8 : 0.35);
  }

  // ---------------------------------------------------------------- vie des corps
  /** point `p` (repère de repos, mètres) de l'os n dans la pose affichée du corps b, dans le monde */
  at(b, n, p, out) {
    b.S.point(b.row, n, p, out);
    return out.applyMatrix4(b.m || M);
  }
  matrix(b) {
    const t0 = b.base,
      w = b.run ? 0 : smooth((b.t - t0) / Math.max(0.2, b.hit - t0)),
      yaw = b.yaw + b.turn * smooth((b.t - t0) / 0.3),
      k = b.k * (1 + (b.gd - 1) * (1 - smooth(b.t / 0.8))),
      sink = b.dive ? b.dive * Math.max(0, b.t - b.life) ** 1.4 : Math.max(0, b.t - b.life) * 0.16;
    let x = b.x,
      z = b.z,
      u = 0;
    if (b.toss) {
      u = clamp((b.t - t0) / Math.max(0.2, b.hit - t0));
      x += b.tx * u;
      z += b.tz * u;
    }
    if (b.lim < 9) {
      // projeté contre une paroi : il s'y arrête
      const p = b.S.point(this.st.a, 'torso', v.set(0, 1.2, 0), v2),
        cs = Math.cos(yaw),
        sn = Math.sin(yaw),
        d = ((p.x * cs + p.z * sn) * b.ux + (p.z * cs - p.x * sn) * b.uz) * b.k + (b.tx * b.ux + b.tz * b.uz) * u - b.lim;
      if (d > 0) {
        x -= b.ux * d;
        z -= b.uz * d;
      }
    }
    q.setFromAxisAngle(UP, yaw);
    let y = b.y0 + (b.y1 - b.y0) * w + (b.tossH ? b.tossH * 4 * u * (1 - u) : 0);
    if (w && (b.nx || b.nz)) {
      // couché sur la pente
      const l = 1 / Math.hypot(b.nx, 1, b.nz);
      q2.setFromUnitVectors(UP, v.set(b.nx * l * w, 1, b.nz * l * w).normalize());
      q.premultiply(q2);
      y -= (b.nx * (x - b.fx1) + b.nz * (z - b.fz1)) * w;
    }
    if (b.hop && b.t < 0.4) y += b.hop * (1 - (b.t / 0.4) ** 2); // saute de la caisse
    const g = b.wide || 1;
    if (b.flat) s3.set(k * 1.16, k * b.flat, k * 1.16);
    else s3.set(k * g, k, k * g);
    return M.compose(v.set(x, y - sink, z), q, s3);
  }
  /** passe au clip `clip` dans un nouveau repère (x, z, cap), en fondu depuis la pose affichée ; m : dernière matrice du corps */
  rebase(b, clip, t0, x, z, yaw, fade) {
    if (b.toss) {
      const u = clamp((b.t - b.base) / Math.max(0.2, b.hit - b.base));
      b.x += b.tx * u;
      b.z += b.tz * u;
    }
    b.toss = b.tossH = b.tx = b.tz = 0;
    const Y0 = b.yaw + b.turn,
      a = Y0 - yaw,
      X = (b.x - x) / b.k,
      Z = (b.z - z) / b.k,
      c = Math.cos(yaw),
      s = Math.sin(yaw),
      y = this.u.low(x, z);
    b.pose = { fix: 1, c: b.row, ang: a, ox: c * X - s * Z, oz: s * X + c * Z, oy: (b.y1 - y) / b.k };
    b.fade = fade;
    b.x = x;
    b.z = z;
    b.yaw = yaw;
    b.turn = 0;
    b.clip = clip;
    b.base = b.t;
    b.t0 = t0;
    b.y0 = y;
    b.frozen = 0;
    const d = DEATHS[clip];
    b.hit = d ? b.t + (d.hit / DEATH_FPS - t0) / b.rate : b.t;
    this.rest(b);
  }
  /** un corps déjà au sol est relancé par une explosion ; f : violence reçue */
  relaunch(b, dx, dz, f) {
    const fb = P(0.5) ? 'F' : 'B',
      clip = 'blow' + fb + (f > 1.5 ? pick([2, 3, 5]) : f > 0.7 ? pick([2, 5, 1]) : pick([1, 4])),
      yaw = Math.atan2(dx, dz) + R(-0.4, 0.4) - PUSH[fb],
      t0 = 0.1;
    // sa propre place : M est celle du dernier corps dessiné, pas la sienne
    if (!b.m) {
      this.st.a = b.row;
      this.matrix(b);
    }
    // le buste repart de l'endroit où il était couché
    this.at(b, 'torso', v.set(0, 1.2, 0), v2);
    const X = v2.x,
      Z = v2.z,
      c = CLIPS[clip],
      p = b.S.point(c.start + Math.round(t0 * c.fps), 'torso', v.set(0, 1.2, 0), v2),
      cs = Math.cos(yaw),
      sn = Math.sin(yaw);
    if (b.creep) this.crawlers--;
    b.crawl = b.creep = b.run = 0;
    this.rebase(b, clip, t0, X - (p.x * cs + p.z * sn) * b.k, Z - (p.z * cs - p.x * sn) * b.k, yaw, 0.18);
    if (f > 1.3 && P(0.6)) {
      // gros calibre : il s'envole plus loin
      b.toss = R(0.15, 0.4) * f;
      b.tossH = R(0.1, 0.25) * f;
      this.rest(b);
    }
    b.down = 0;
    b.flat = 0;
    b.life = Math.max(b.life, b.t + 3);
    b.char1 = Math.max(b.char1, R(0.15, 0.4));
    if (!this.gore) return;
    b.pool = Math.max(b.pool, 0.2);
    const n = f > 1.6 ? 3 : f > 0.7 ? 2 : P(0.6) ? 1 : 0,
      L = shuffle([...LIMBS, 'head', ...(f > 0.9 ? ['upper'] : [])]);
    for (let i = 0; i < n; i++) b.cuts.push({ t: b.t, n: L[i], v: 0.8 + f * 0.3, up: 0.7 + f * 0.3 });
  }
  /** explosion : relance ce qui est déjà au sol dans le rayon ; p : violence (0 à 3) */
  blast(x, z, r, p) {
    this.gore = this.u.gore && !!this.b.bat;
    let n = 0;
    for (const b of this.L) {
      if (b.end || b.t < 0.14 || b.run || this.recul(b) > 0.5) continue; // celui que le sol a repris ne ressort pas
      const X = b.down ? (b.fx1 ?? b.x) : b.x,
        Z = b.down ? (b.fz1 ?? b.z) : b.z,
        dx = X - x,
        dz = Z - z,
        d = Math.hypot(dx, dz);
      if (d > r || (!b.down && b.t - b.base < 0.4)) continue;
      const f = (1.15 - d / r) * Math.max(0.3, p);
      if (f < 0.25) continue;
      n++;
      const l = d || 1;
      this.relaunch(b, d > 0.05 ? dx / l : R(-1, 1), d > 0.05 ? dz / l : R(-1, 1), f);
      if (this.gore && n < 6) {
        this.b.burst(X, b.y0 + 0.12, Z, dx / l, dz / l, 0.9 + f * 0.5, 0.7);
        this.b.chunks(X, b.y0 + 0.1, Z, 1.5 + f, 1 + f * 0.6, dx / l, dz / l);
      }
    }
    for (const o of this.bits) {
      if (o.end || o.t < 0.25 || this.recul(o) > 0.5) continue;
      const dx = o.p.x - x,
        dz = o.p.z - z,
        d = Math.hypot(dx, dz);
      if (d > r) continue;
      const f = (1.1 - d / r) * Math.max(0.3, p) ** 0.7,
        l = d || 1;
      o.v.set((dx / l) * f * R(0.6, 1.5) + R(-0.4, 0.4), R(1, 2.1) * f + 0.3, (dz / l) * f * R(0.6, 1.5) + R(-0.4, 0.4));
      o.ax.set(R(-1, 1), R(-1, 1), R(-1, 1)).normalize();
      o.w = R(6, 14);
      o.still = o.low = o.rest = o.flat = 0;
      o.down = 1;
      n++;
    }
    this.junk.blast(x, z, r, Math.max(0.3, p) ** 0.7);
    if (this.gore && n > 1 && p > 1) this.shower(x, z, r, n * 3);
  }
  /** une chenille ou une roue passe sur ce qui est au sol ; vrai si un corps vient d'être écrasé */
  crush(x, z, r, dx, dz) {
    if (!this.u.gore || !this.b.bat) return false;
    const B = this.b;
    let hit = false;
    for (const b of this.L) {
      if (!b.down || b.run || b.end || b.dive) continue;
      const X = b.fx1 - x,
        Z = b.fz1 - z,
        R1 = r + 0.13;
      if (X * X + Z * Z > R1 * R1 || this.t - b.cr < 0.5) continue;
      b.cr = this.t;
      if (b.flat) {
        if (P(0.4)) hit = true; // déjà broyé : il tache encore un peu les chenilles
        continue;
      }
      hit = true;
      b.flat = R(0.3, 0.42);
      b.frozen = 0;
      if (b.creep) this.crawlers--;
      b.crawl = b.creep = 0;
      b.wet = b.char1 > 0.6 ? b.wet : 1;
      const l = Math.hypot(dx, dz) || 1,
        ux = dx / l,
        uz = dz / l;
      if (P(0.7)) b.cuts.push({ t: b.t, n: pick(LIMBS), v: 0.4, up: 0.3 });
      B.stain({ x: b.fx1, z: b.fz1, dx: ux, dz: uz, s: R(0.26, 0.34), c: pick(POOL), a: 0.97 });
      B.stain({ x: b.fx1 + ux * 0.34, z: b.fz1 + uz * 0.34, dx: ux, dz: uz, s: R(0.3, 0.42), asp: 0.55, c: SMEAR });
      B.burst(b.fx1, b.y1 + 0.05, b.fz1, ux, uz, 0.9, 0.4);
      for (let i = 0; i < 2; i++) this.chuck(pick(['meat1', 'gut', 'meat2']), b.fx1, b.y1 + 0.05, b.fz1, ux, uz, 0.6, 0.6, b);
      this.snd('gore', b.fx1, b.fz1, 0.4, 0.2);
    }
    for (const o of this.bits)
      if (o.still && !o.gun && !o.flat && (o.p.x - x) ** 2 + (o.p.z - z) ** 2 < (r + 0.05) ** 2) {
        o.flat = 0.4;
        o.m = null;
        hit = true;
        B.stain({ x: o.p.x, z: o.p.z, dx, dz, s: R(0.12, 0.18), c: pick(SPLAT) });
      }
    for (const o of this.junk.L)
      if (o.still && o.red && !o.flat && (o.p.x - x) ** 2 + (o.p.z - z) ** 2 < (r + 0.03) ** 2) {
        o.flat = 0.35;
        o.p.y -= o.r * 0.6;
        o.redo = 1;
      }
    return hit;
  }
  step(dt) {
    const L = this.L,
      sol = this.u.sol,
      N = L.length;
    // un corps en retrait ne porte plus d'ombre
    let m = N;
    while (m > 0 && N - m < this.shade && L[m - 1].t < 4) m--;
    this.t += dt;
    this.gore = this.u.gore && !!this.b.bat;
    this.tick = (this.tick || 0) + 1;
    this.st.bx = this.st.bz = 0;
    // d'abord ceux qui portent une ombre (corps récents, morceaux en vol), puis les autres
    for (let i = N - 1; i >= m; i--) this.stepBody(L[i], dt);
    for (let i = 0; i < this.bits.length; i++) if (!this.bits[i].low) this.stepBit(this.bits[i], dt);
    for (const k in sol) {
      sol[k].cast = sol[k].used;
      sol[k].ld.cast = sol[k].ld.used;
    }
    for (let i = m - 1; i >= 0; i--) this.stepBody(L[i], dt);
    for (let i = 0; i < this.bits.length; i++) if (this.bits[i].tick !== this.tick) this.stepBit(this.bits[i], dt);
    // en rafale, le ménage se fait une fois par image
    const f = this.part;
    this.room(this.L, this.max * f);
    this.room(this.bits, this.maxBits * f);
    this.sweep(this.bits);
    this.sweep(this.L);
    this.junk.step(dt, this.b, this.gore, this.noise);
    if (this.rains.length) {
      let n = 0;
      for (const q of this.rains) {
        if ((q.t -= dt) > 0) this.rains[n++] = q;
        else if (this.gore) this.b.rain(q.x, q.z, q.r, q.n);
      }
      this.rains.length = n;
    }
  }
  /** dessine un corps ou un morceau, dans le maillage détaillé s'il est près de la caméra */
  draw(S, m, st, x, y, z) {
    const u = this.u;
    if (!u.seen(x, y, z, 0.5)) return;
    let q3 = u.close(x, y, z) ? S : S.ld;
    if (q3.used >= q3.maxCount) q3 = q3 === S ? S.ld : S; // plein : l'autre maillage prend la suite, aucun corps ne disparaît
    if (q3.used < q3.maxCount) q3.put(q3.used++, m, st);
  }
  stepBody(b, dt) {
    const st = this.st;
    b.t += dt;
    if (b.t < 0) return; // il n'a pas encore sauté du véhicule
    if (b.end || b.t > b.life + ENFONCE) {
      b.end = 1;
      return;
    }
    if (b.frozen && b.t < b.life) {
      // immobile depuis longtemps : rien n'est recalculé
      st.a = st.b = b.row;
      st.k = st.w = 0;
      st.mask = b.mask | b.hide | b.look;
      st.blood = this.gore ? b.wet : 0;
      st.sd = b.sd;
      st.char = b.char;
      this.teindre(st, b, 0.86 - 0.3 * b.char);
      this.draw(b.S, b.m, st, b.fx1, b.y1, b.fz1);
      return;
    }
    const F = this.u.fx,
      B = this.b,
      gore = this.gore,
      S = b.S;
    b.m = null;
    let time = (b.t - b.base) * b.rate + b.t0;
    if (b.run) time = this.runs(b, dt, time);
    else if (b.creep) time = this.creeps(b, dt);
    else if (b.crawl && b.t > b.hit + 0.42) {
      if (gore) this.crawls(b);
      else b.crawl = 0;
      time = (b.t - b.base) * b.rate + b.t0;
    }
    S.rows(st, b.clip, time);
    b.row = st.k > 0.5 ? st.b : st.a;
    if (b.curl && b.t > b.hit + b.curl && !b.run) {
      this.curls(b);
      S.rows(st, b.clip, 0);
      b.row = st.a;
      time = 0;
    }
    const m = this.matrix(b),
      since = b.t - b.base;
    st.mask = b.mask | b.hide | b.look;
    // fondu depuis la dernière pose (vivante, ou couchée dans un autre repère)
    st.w = b.pose && since < b.fade ? 1 - since / b.fade : 0;
    if (st.w) {
      const p = b.pose;
      st.c = p.c;
      if (p.fix) {
        st.w = Math.min(-0.002, -smooth(1 - since / b.fade));
        st.d = p.oy;
        st.k2 = p.ang;
        st.bx = p.ox;
        st.bz = p.oz;
      } else {
        st.d = p.d;
        st.k2 = p.k2;
      }
    }
    // membres tranchés
    for (const c of b.cuts)
      if (!c.done && b.t >= c.t) {
        c.done = 1;
        this.sever(b, c);
        st.mask = b.mask | b.hide | b.look;
      }
    if (b.gone) {
      // haut du corps volatilisé, une fois les bras lancés
      b.mask |= b.gone;
      b.look &= TONES;
      b.gone = 0;
      st.mask = b.mask | b.hide | b.look;
    }
    if (b.gun && b.t > 0.06) {
      b.gun = 0;
      b.hide |= CUT.gun.bits;
      this.piece(b, 'gun', b.row, R(-0.5, 0.5), 0.9, R(-0.5, 0.5), 5);
    }
    for (const f of b.fx)
      if (!f.done && b.t >= f.t) {
        f.done = 1;
        f.f(b);
      }
    // moignons : jets qui faiblissent
    if (gore && b.stumps.length && (b.drip -= dt) <= 0) {
      b.drip = 0.045 / this.k;
      for (const s of b.stumps) {
        const a = b.t - s.t;
        if (a > 2 || P(a / 2.4) || !S.restPivots[s.p]) continue;
        this.at(b, s.n, S.restPivots[s.p], v2);
        const x = v2.x,
          y = v2.y,
          z = v2.z,
          pulse = 0.7 + 0.5 * Math.sin(b.t * 17); // artère : par saccades
        B.fall(
          x,
          y,
          z,
          R(-0.35, 0.35),
          R(0.3, 1.15) * (1.2 - a * 0.45) * pulse,
          R(-0.35, 0.35),
          P(0.6) ? DROPS : pick(STRING),
          R(0.028, 0.054),
          P(0.22) ? R(0.05, 0.12) : 0
        );
      }
    }
    if (!b.down && !b.run && b.t >= b.hit) this.land(b, gore);
    if (b.char1) b.char = Math.min(b.char1, b.char + dt * (b.fire ? 0.6 : 2.5));
    if (dt > 0) this.burn(b, dt, F);
    if (b.shock !== undefined && b.t < 0.7 && P(dt * 26 * this.k) && F.spark) {
      this.at(b, 'torso', v.set(R(-0.2, 0.2), R(1, 1.7), R(-0.1, 0.15)), v2);
      F.spark.add({
        x: v2.x,
        y: v2.y,
        z: v2.z,
        vx: R(-0.6, 0.6),
        vy: R(0, 0.8),
        vz: R(-0.6, 0.6),
        grav: 3,
        life: R(0.1, 0.25),
        s0: 0.035,
        s1: 0.01,
        r: 2.2,
        g: 2.8,
        b: 4
      });
    }
    st.blood = gore ? b.wet * smooth(b.t / 0.35) : 0;
    st.sd = b.sd;
    st.char = b.char;
    this.teindre(st, b, 0.86 - 0.3 * b.char);
    this.draw(S, m, st, b.run || b.creep ? b.x : b.fx1, b.y0 + 0.15, b.run || b.creep ? b.z : b.fz1);
    st.bx = st.bz = 0;
    // plus rien ne bouge : on fige
    const d = CLIPS[b.clip];
    if (
      !b.run &&
      !b.crawl &&
      !b.creep &&
      !b.fire &&
      !b.smoke &&
      !b.hot &&
      b.t > b.hit + 2.2 &&
      time > d.count / d.fps + 0.4 &&
      since > b.fade &&
      b.t < b.life &&
      (!b.char1 || b.char >= b.char1)
    ) {
      b.frozen = 1;
      b.m = b.keep.copy(M);
      b.cuts.length = b.fx.length = b.stumps.length = 0;
    }
  }
  /** encore debout : brûlé vif ou rescapé d'un véhicule, il court et sa trajectoire se courbe */
  runs(b, dt) {
    const near = this.tower(b.x + Math.sin(b.yaw) * 0.4, b.z + Math.cos(b.yaw) * 0.4, 0.66),
      low = this.u.low;
    if (near) b.yaw += (Math.sin(b.yaw - Math.atan2(near.x - b.x, near.z - b.z)) < 0 ? -11 : 11) * dt;
    else {
      const up = low(b.x + Math.sin(b.yaw) * 0.35, b.z + Math.cos(b.yaw) * 0.35) - b.y0;
      b.yaw += (up > 0.15 || up < -0.25 ? (b.bend < 0 ? -11 : 11) : b.bend) * dt; // paroi, ou bord d'un pont
    }
    const c = CLIPS[b.clip],
      s = b.speed * b.k * dt;
    b.x += Math.sin(b.yaw) * s;
    b.z += Math.cos(b.yaw) * s;
    b.y0 = b.y1 = low(b.x, b.z);
    b.ph += (b.speed * dt) / c.stride;
    const time = ((b.ph / c.cyc) * c.count) / c.fps;
    if (b.t < b.run) return time;
    // il s'écroule
    b.pose = b.S.rows({}, b.clip, time, true);
    b.fade = 0.13;
    b.life += b.t;
    b.base = b.t;
    b.run = 0;
    b.clip = b.falls ? pick(b.falls) : 'burnfall';
    b.t0 = 0;
    b.hit = b.t + DEATHS[b.clip].hit / DEATH_FPS / b.rate;
    this.rest(b);
    if (this.gore && b.falls) this.b.burst(b.x, b.y0 + 1.2 * b.k, b.z, Math.sin(b.yaw), Math.cos(b.yaw), 0.9);
    return 0;
  }
  /** touché mais vivant : il se met à ramper, ou se tord sur le dos */
  crawls(b) {
    const S = b.S,
      r = S.restPivots,
      up = DEATHS[b.clip] ? DEATHS[b.clip].up : -1;
    if (b.mask & (BIT.torso | BIT.head | BIT.pelvis)) return void (b.crawl = 0);
    // lignes et repère actuels
    S.rows(this.st, b.clip, (b.t - b.base) * b.rate + b.t0);
    b.row = this.st.k > 0.5 ? this.st.b : this.st.a;
    const m = this.matrix(b),
      hip = S.point(b.row, 'pelvis', r.pelvis, new V3()).applyMatrix4(m),
      neck = S.point(b.row, 'torso', r.head, new V3()).applyMatrix4(m),
      back = up > 0 || (b.mask & ARMS) === ARMS; // sur le dos, ou plus de bras pour ramper
    let yaw = Math.atan2(neck.x - hip.x, neck.z - hip.z);
    if (back) yaw += Math.PI;
    this.rebase(b, back ? 'writhe' : 'crawl', 0, hip.x, hip.z, yaw, 0.55);
    b.creep = 1;
    this.crawlers++;
    b.dying = b.t + b.crawl;
    b.crawl = 0;
    b.ph = 0;
    b.bend = R(-0.35, 0.35);
    b.trail = 0;
    if (!(b.mask & BIT.weapon)) {
      b.hide |= BIT.weapon;
      this.piece(b, 'gun', b.row, 0, 0.1, 0, 0.5);
    }
  }
  /** les muscles se rétractent dans les flammes : il finit recroquevillé sur le côté, poings au menton */
  curls(b) {
    const S = b.S,
      r = S.restPivots,
      m = this.matrix(b),
      hip = S.point(b.row, 'pelvis', r.pelvis, new V3()).applyMatrix4(m),
      neck = S.point(b.row, 'torso', r.head, new V3()).applyMatrix4(m);
    b.curl = 0;
    if (b.mask & (BIT.torso | BIT.pelvis)) return;
    this.rebase(b, 'curl', 0, hip.x, hip.z, Math.atan2(neck.x - hip.x, neck.z - hip.z), R(1.4, 2.4));
    b.down = 1;
    b.hit = b.t;
  }
  creeps(b, dt) {
    const c = CLIPS[b.clip],
      left = b.dying - b.t,
      low = this.u.low,
      B = this.b;
    if (left <= 0) {
      // il ne bouge plus
      b.creep = 0;
      this.crawlers--;
      this.rebase(b, b.clip + 'die', 0, b.x, b.z, b.yaw, 0.7);
      b.hit = b.t + 0.1;
      b.down = 1;
      b.life = Math.max(b.life, b.t + 3);
      if (this.gore) B.stain({ x: b.x, z: b.z, s: R(0.2, 0.3), c: pick(POOL), grow: 0.35, wait: 0.2 });
      return 0;
    }
    const tired = Math.min(1, left / 1.6);
    if (b.clip === 'writhe') {
      b.ph += dt * 1.5 * (0.35 + 0.65 * tired);
      return b.ph;
    }
    // un bras en moins : il se traîne deux fois moins vite
    const sp = (b.mask & ARMS ? 0.42 : 0.72) * tired * b.k,
      s = sp * dt;
    b.yaw += b.bend * dt;
    const nx = b.x + Math.sin(b.yaw) * s,
      nz = b.z + Math.cos(b.yaw) * s;
    const up = low(nx + Math.sin(b.yaw) * 0.2, nz + Math.cos(b.yaw) * 0.2) - b.y0;
    if (up < 0.12 && up > -0.25 && !this.tower(nx + Math.sin(b.yaw) * 0.2, nz + Math.cos(b.yaw) * 0.2, 0.55)) {
      b.x = nx;
      b.z = nz;
    } else b.bend = b.bend < 0 ? -1.5 : 1.5;
    b.y0 = b.y1 = low(b.x, b.z);
    b.fx1 = b.x;
    b.fz1 = b.z;
    b.ph += (sp * dt) / b.k / c.stride;
    if ((b.trail += s) > 0.075 && this.gore) {
      b.trail = 0;
      const legs = b.mask & LEGS,
        back = legs ? 0.1 : 0.02;
      B.stain({
        x: b.x - Math.sin(b.yaw) * back,
        z: b.z - Math.cos(b.yaw) * back,
        dx: Math.sin(b.yaw),
        dz: Math.cos(b.yaw),
        s: legs ? 0.122 : 0.1,
        asp: R(0.55, 0.85),
        c: SMEAR,
        a: 0.92
      });
      if (P(0.3)) B.stain({ x: b.x + R(-0.06, 0.06), z: b.z + R(-0.06, 0.06), s: R(0.05, 0.08), c: DOTS });
    }
    return ((b.ph / c.cyc) * c.count) / c.fps;
  }
  /** tranche le membre c.n du corps b : os masqués, morceau projeté, jet de sang ; (c.dx,c.dz) sens imposé, c.dry sans sang */
  sever(b, c) {
    const C = CUT[c.n];
    if ((b.mask & C.bits) === C.bits || b.mask & BIT[C.own]) return;
    const S = b.S,
      r = S.restPivots,
      p = this.at(b, C.own, r[C.at], new V3()),
      up = c.up ?? 0.7,
      sp = c.v ?? 0.8,
      a = R(0, 6.28),
      d = DEATHS[b.clip],
      hd = c.dx !== undefined ? Math.atan2(c.dx, c.dz) : b.yaw + b.turn + (d ? d.dir : 0),
      full = this.bits.length / this.maxBits;
    // terrain déjà couvert de membres : tous ne donnent plus de morceau, ceux qui y sont restent
    if (full < 0.7 || c.n === 'upper' || P(1.5 - full * 1.2))
      this.piece(
        b,
        c.n,
        b.row,
        Math.sin(hd) * R(0.4, 1.4) * sp + Math.cos(a) * R(0.15, 0.7) * sp,
        R(1.2, 2.5) * up,
        Math.cos(hd) * R(0.4, 1.4) * sp + Math.sin(a) * R(0.15, 0.7) * sp,
        c.n === 'head' ? 11 : 13
      );
    b.mask |= C.bits;
    if (c.n === 'upper') b.look &= TONES;
    if (c.dry) return;
    b.stumps.push({ n: C.own, p: C.at, t: b.t });
    b.pool = Math.max(b.pool, 0.3);
    this.b.burst(p.x, p.y, p.z, Math.cos(a), Math.sin(a), c.n === 'upper' ? 1.8 : 0.9, 0.6);
    if (c.n === 'upper') {
      this.b.cloud(p.x, p.y, p.z, Math.sin(hd), Math.cos(hd), 0.4, 0.8);
      this.chuck('gut', p.x, p.y, p.z, Math.sin(hd), Math.cos(hd), 0.7, 0.8, b);
    }
    if (c.t > 0) this.snd('gore', b.x, b.z, 0.35, 0.15);
  }
  /** le corps touche le sol : bruit, poussière, flaque, traînée */
  land(b, gore) {
    b.down = 1;
    b.bas ||= b.t;
    const F = this.u.fx,
      B = this.b,
      x = b.fx1 ?? b.x,
      z = b.fz1 ?? b.z,
      p = this.at(b, 'torso', v.set(0, 1.2, 0), new V3());
    const w = B.wet(x, z);
    if (w) {
      // il coule en une seconde et demie, le sang s'étale à la surface
      b.life = Math.min(b.life, b.t + 0.12);
      b.dive = 0.3;
      b.fire = b.smoke = b.crawl = 0;
      b.stumps.length = 0;
      return B.plunge(x, z, 0.42, gore && b.char1 < 0.6 ? 1 : 0, w);
    }
    if (B.sears(x, z, 0.45)) {
      // tombé au bord d'une coulée de lave : il prend feu et noircit
      b.fire = b.smoke = b.t + BRULE;
      b.char1 = Math.max(b.char1, 0.92);
    }
    this.snd('body_fall', x, z, 0.36, 0.1);
    if (F.dust && this.u.seen(p.x, p.y, p.z, 0.4)) F.dust(p.x, p.z, 0.22, Math.max(1, Math.round(1.5 * this.k)));
    if (gore && b.pool) {
      const a = R(0, 6.28);
      B.stain({
        x: x + R(-0.03, 0.03),
        z: z + R(-0.03, 0.03),
        dx: Math.cos(a),
        dz: Math.sin(a),
        s: b.pool * 1.05,
        c: pick(POOL),
        wait: 0.35,
        grow: R(0.14, 0.34),
        a: 0.97
      });
      // il a glissé ou roulé : traînée
      const dx = x - p.x,
        dz = z - p.z,
        l = Math.hypot(dx, dz);
      if (l > 0.14)
        B.stain({
          x: p.x + dx * 0.45,
          z: p.z + dz * 0.45,
          dx: dx / l,
          dz: dz / l,
          s: l * 0.62 + 0.08,
          asp: Math.min(1, 0.17 / (l * 0.62 + 0.08)),
          c: SMEAR,
          wait: 0.12,
          a: 0.85
        });
      if (b.mask) B.stain({ x: p.x, z: p.z, dx: Math.sin(a), dz: Math.cos(a), s: R(0.16, 0.26), c: ROUND, wait: 0.03 });
    }
    if (b.char1 > 0.4) B.stain({ x, z, s: R(0.2, 0.3), c: pick(POOL), wait: 0.4, grow: 0.5, a: 0.55, soot: 1 });
  }
  /** flammes puis fumée sur le corps */
  burn(b, dt, F) {
    if (b.hot > 0) {
      // bords cautérisés : rouge cerise qui s'éteint
      b.hot = Math.max(0, b.hot - dt);
      if (F.glow && b.hotAt && b.S.restPivots[b.hotAt[1]]) {
        const f = Math.min(1, b.hot / 1.4);
        this.at(b, b.hotAt[0], b.S.restPivots[b.hotAt[1]], v2);
        F.glow.add({ x: v2.x, y: v2.y, z: v2.z, s0: 0.05, one: 1, r: 2.2 * f, g: 0.6 * f * f, b: 0.12 * f * f });
      }
    }
    if (b.fire > 0 && F.flame) {
      const s = Math.min(1, (b.fire - b.t) / 0.9);
      if (s <= 0) b.fire = 0;
      else if (this.u.seen(b.x, b.y0, b.z, 1))
        for (let i = P(dt * 42 * this.k * (0.35 + 0.65 * s)) ? 1 : 0; i > 0; i--) {
          const n = pick(['torso', 'torso', 'torso', 'head', 'armL', 'armR', 'thighL', 'thighR', 'pelvis']);
          this.at(b, n, b.S.restPivots.mid[n], v2);
          F.flame(
            v2.x + R(-0.03, 0.03),
            v2.y - 0.01,
            v2.z + R(-0.03, 0.03),
            R(0.075, 0.145) * (0.55 + 0.45 * s),
            R(-0.08, 0.08),
            R(0.3, 0.62),
            R(-0.08, 0.08),
            R(0.28, 0.46)
          );
        }
    }
    if (b.smoke > 0 && F.puff) {
      const s = (b.smoke - b.t) / b.smoke;
      if (s <= 0) b.smoke = 0;
      else if (P(dt * 5 * this.k * (0.3 + s)) && this.u.seen(b.x, b.y0, b.z, 1)) {
        this.at(b, b.mask & BIT.torso ? 'pelvis' : 'torso', v.set(0, b.mask & BIT.torso ? 0.95 : 1.25, 0), v2);
        F.puff(v2.x, v2.y + 0.05, v2.z, R(0.16, 0.32), b.char1 > 0.9 ? 0.08 : 0.22, 0.34 * (0.4 + s), 1, 0.42);
      }
    }
  }
  stepBit(o, dt) {
    const st = this.st,
      B = this.b,
      gore = this.gore;
    o.tick = this.tick;
    o.t += dt;
    if (o.end || o.t > o.life + ENFONCE) {
      o.end = 1;
      return;
    }
    st.w = st.k = 0;
    st.a = st.b = o.row;
    st.mask = o.mask;
    st.blood = gore && !o.gun ? o.wet : 0;
    st.sd = o.sd;
    st.char = o.gun ? 0 : o.char;
    this.teindre(st, o, 0.86);
    if (o.m && o.still && o.t < o.life) {
      this.draw(o.S, o.m, st, o.p.x, o.p.y, o.p.z);
      return;
    }
    if (!o.still) {
      let g = this.u.low(o.p.x, o.p.z) + o.r;
      if (o.gy !== undefined && g - o.gy > 0.2 && g - o.p.y > 0.12) {
        // paroi : le morceau rebondit au lieu de remonter dessus
        o.p.x = o.bx;
        o.p.z = o.bz;
        o.v.x *= -0.35;
        o.v.z *= -0.35;
        g = o.gy;
      }
      o.gy = g;
      o.bx = o.p.x;
      o.bz = o.p.z;
      o.v.y -= G * dt;
      o.p.addScaledVector(o.v, dt);
      q.setFromAxisAngle(o.ax, o.w * dt);
      o.q.premultiply(q).normalize();
      const w = o.p.y < SURF && !o.sunk ? B.wet(o.p.x, o.p.z) : 0;
      if (w) {
        // tombé à l'eau, d'un coup ou en roulant du pont : il coule, l'arme plus vite
        o.sunk = 1;
        o.life = o.t;
        o.quick = 1;
        B.plunge(o.p.x, o.p.z, 0.2, gore && !o.gun && o.wet > 0 ? 0.8 : 0, w);
      }
      if (o.sunk) {
        const f = Math.exp(-dt * 5);
        o.v.x *= f;
        o.v.z *= f;
        o.w *= f;
        o.v.y = o.gun ? -0.6 : -0.32;
        if (o.p.y < g || w === 2) o.end = 1;
      }
      if (o.p.y < g) {
        const hard = -o.v.y;
        o.p.y = g;
        o.v.y = hard > 0.5 ? hard * (o.gun ? 0.2 : 0.3) : 0;
        o.v.x *= 0.62;
        o.v.z *= 0.62;
        o.w *= 0.5;
        if (o.down < 3 && hard > 0.4) {
          o.down++;
          if (!o.gun && gore && o.wet > 0) {
            B.stain({ x: o.p.x, z: o.p.z, dx: o.v.x, dz: o.v.z, s: R(0.12, 0.2) / (0.6 + o.down * 0.4), c: P(0.6) ? ROUND : pick(SPLAT) });
            if (o.down === 1) this.snd('impact_flesh', o.p.x, o.p.z, 0.2, 0.15);
          }
        }
        o.low = 1;
        o.bas ||= o.t;
      }
      if (o.low) {
        // au sol : il s'aplatit et finit de rouler
        const f = Math.exp(-dt * (o.round ? 2.2 : 6));
        o.v.x *= f;
        o.v.z *= f;
        if (o.round) {
          const l = Math.hypot(o.v.x, o.v.z);
          if (l > 0.01) o.ax.set(o.v.z / l, 0, -o.v.x / l);
          o.w = l / o.r;
        } else o.w *= Math.exp(-dt * 5);
        if (o.long) {
          v.copy(o.long).applyQuaternion(o.q);
          v2.set(v.x, 0, v.z);
          if (v2.lengthSq() > 1e-4) {
            q.setFromUnitVectors(v, v2.normalize());
            q2.identity().slerp(q, 1 - Math.exp(-dt * 11));
            o.q.premultiply(q2);
          }
        }
        if (o.p.y - g < 0.004 && Math.hypot(o.v.x, o.v.z) < 0.03 && Math.abs(o.v.y) < 0.3 && o.w < 0.25) {
          if ((o.rest = (o.rest || 0) + dt) > 0.4) {
            o.still = 1;
            o.p.y = g;
            if (!o.gun && gore && o.wet > 0)
              B.stain({ x: o.p.x, z: o.p.z, dx: R(-1, 1), dz: R(-1, 1), s: R(0.09, 0.16), c: pick(POOL), grow: 0.5, wait: 0.1 });
          }
        } else o.rest = 0;
      }
      if (!o.gun && gore && o.wet > 0 && !o.low && !o.sunk && (o.drip -= dt) <= 0) {
        // traînée de gouttes derrière le membre
        o.drip = 0.03 / this.k;
        B.fall(
          o.p.x,
          o.p.y,
          o.p.z,
          o.v.x * 0.4 + R(-0.2, 0.2),
          o.v.y * 0.4,
          o.v.z * 0.4 + R(-0.2, 0.2),
          P(0.55) ? DROPS : pick(STRING),
          R(0.03, 0.056),
          P(0.2) ? R(0.05, 0.11) : 0
        );
      }
    }
    const sink = o.sunk ? 0 : Math.max(0, o.t - o.life) * 0.12;
    if (o.flat) s3.set(o.k * 1.15, o.k, o.k * 1.15);
    else s3.setScalar(o.k);
    M.compose(v.set(o.p.x, o.p.y - sink, o.p.z), o.q, s3).multiply(M2.makeTranslation(-o.c.x, -o.c.y, -o.c.z));
    if (o.flat) {
      // écrasé : aplati dans le repère du monde
      const E = M.elements,
        y0 = o.p.y - o.r - sink;
      for (let i = 1; i < 16; i += 4) E[i] = i === 13 ? y0 + (E[i] - y0) * o.flat : E[i] * o.flat;
    }
    if (o.still && o.t < o.life) o.m = o.keep.copy(M);
    this.draw(o.S, M, st, o.p.x, o.p.y, o.p.z);
  }
}
