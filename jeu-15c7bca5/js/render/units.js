// Ennemis : infanterie animée (allures, tirs, réactions aux balles et aux obus), barres de vie ; véhicules dans vehicles.js, morts et sang dans gore.js.
// Foule : seuls les soldats que la caméra voit sont animés et dessinés ; de près le maillage détaillé (1800 triangles), au-delà la version de
// loin (350) ; les morts ont leur propre maillage de loin, avec les plaies. Une ombre de 190 triangles pour les vivants et les corps récents.
import * as THREE from '../../vendor/three.min.js';
import { loadModel, S } from './models.js';
import { Vehicles } from './vehicles.js';
import { ENEMIES } from '../data/enemies.js';
import { skinOf } from '../data/themes.js';
import { CROWD } from '../sim/world.js';
import { waterDist } from '../sim/map.js';
import { MAN, BUILD, RASE } from '../data/scale.js';
import { makeSoldierMesh, CLIPS, OPT, TONE, VIF, fireClip, FIRE_MAX } from './soldieranim.js';
import { Blood, Corpses } from './gore.js';
import { Vivants, GRAND } from './vivants.js';
import { soin } from './engine.js';

const NONE = () => {},
  M = new THREE.Matrix4(),
  VP = new THREE.Matrix4(),
  v3 = new THREE.Vector3(),
  p3 = new THREE.Vector3(),
  q4 = new THREE.Quaternion(),
  sc = new THREE.Vector3(),
  UP = new THREE.Vector3(0, 1, 0),
  R = (a, b) => a + Math.random() * (b - a),
  wrap = a => ((((a + Math.PI) % 6.283185) + 6.283185) % 6.283185) - Math.PI;
/** allure de base selon le type, la vitesse réelle (m/s) et le tirage du soldat : la foulée reste crédible à toute vitesse */
function gait(type, v, s) {
  if (type === 'blinde') return 'shield';
  if (v < 1.6) return type === 'commando' ? 'crouch' : s < 0.5 ? 'walk' : 'patrol';
  if (v > 3) return s < 0.72 ? 'run' : s < 0.86 ? 'jog' : 'duck';
  if (type === 'commando') return s < 0.75 ? 'crouch' : 'stalk';
  if (type === 'medic') return s < 0.7 ? 'jog' : 'run';
  return s < 0.36 ? 'jog' : s < 0.76 ? 'stalk' : 'crouch';
}
/** treillis d'infanterie des sols clairs */
const OLIVE = new THREE.Color(0x78805c);
/** distance à la caméra où les repères de la vue d'ensemble apparaissent, puis sont pleins */
const FAR = [17, 22];
/** ces types tirent sur les tours en marchant */
const SHOOTERS = { soldat: 1, commando: 1, eclaireur: 0.45 };
/** surface de la glace (terrain.js, makeWater) : elle porte hommes, corps et engins */
const ICE = -0.045;
/** seule l'infanterie d'élite garde une barre de vie */
const BARS = { blinde: 1, medic: 1, commando: 1 };

/** route au point (x,z) si elle passe sous une butte de tunnel : niveau des deux bouches, même quand un plateau la recouvre ; sinon null */
function under(tunnels, x, z) {
  for (let k = 0; k < tunnels.length; k++) {
    const T = tunnels[k],
      box = T.box;
    if (x < box[0] || x > box[1] || z < box[2] || z > box[3]) continue;
    const P = T.pts, // x, z à la suite : cette recherche a lieu pour chaque soldat, à chaque image
      n = P.length / 2 - 1;
    let d = 0.5, // carré de la demi-largeur du passage (0,7 case)
      q = 0;
    for (let i = 0; i <= n; i++) {
      const u = P[i * 2] - x,
        v = P[i * 2 + 1] - z;
      if (u * u + v * v < d) {
        d = u * u + v * v;
        q = i;
      }
    }
    if (q > 0 && q < n) return T.y[0] + ((T.y[1] - T.y[0]) * q) / n;
  }
  return null;
}

class Bars {
  /** barres de vie, et repère discret (œil barré) des groupes furtifs non détectés */
  constructor(max) {
    this.max = max;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.A = new THREE.InstancedInterleavedBuffer(new Float32Array(max * 8), 8, 1);
    this.A.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', new THREE.InterleavedBufferAttribute(this.A, 4, 0));
    g.setAttribute('iB', new THREE.InterleavedBufferAttribute(this.A, 4, 4));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        vertexShader: `attribute vec4 iA,iB; varying vec2 u; varying vec4 b; void main(){ u = position.xy * .5 + .5; b = iB; vec4 m = viewMatrix * vec4( iA.xyz, 1. ); m.xy += position.xy * vec2( iA.w, iB.z > 1.5 ? iA.w : .02 + iA.w * .014 ); gl_Position = projectionMatrix * m; }`,
        fragmentShader: `varying vec2 u; varying vec4 b; void main(){
          if ( b.z > 2.5 ) {
            // feu rouge d'un petit drone
            float l = length( u * 2. - 1. ), k = 1. - smoothstep( .10, .34, l );
            gl_FragColor = vec4( mix( vec3( .95, .05, .02 ), vec3( 1., .55, .4 ), k ), min( 1., k + .55 * exp( -l * l * 7. ) * ( 1. - l * l ) ) * b.x ); if ( gl_FragColor.a < .02 ) discard; return;
          }
          if ( b.z > 1.5 ) {
            vec2 p = u * 2. - 1.; float l = length( vec2( p.x, abs( p.y ) + .62 ) ), aa = max( fwidth( p.x ), .02 );
            float eye = max( 1. - smoothstep( .085, .085 + aa, abs( l - 1.02 ) ), 1. - smoothstep( .2, .2 + aa, length( p ) ) ) * step( abs( p.x ), .9 ), d = abs( p.x - p.y ) * .707, m = step( abs( p.x + p.y ), 1.3 );
            float bar = ( 1. - smoothstep( .07, .07 + aa, d ) ) * m, gap = 1. - smoothstep( .17, .17 + aa, d ) * 1.; eye = max( eye * ( 1. - gap * m ), bar );
            gl_FragColor = vec4( vec3( .80, .79, .66 ), eye * b.x ); if ( gl_FragColor.a < .02 ) discard; return;
          }
          vec2 e = min( u, 1. - u ); float bd = step( .022 * b.w, e.x ) * step( .18, e.y ); vec3 c = mix( vec3( 1.1, .16, .06 ), vec3( .95, .75, .15 ), smoothstep( .2, .55, b.x ) ); c = mix( c, vec3( .30, .85, .28 ), smoothstep( .55, .8, b.x ) ); float f = step( u.x, b.x ); vec3 k = mix( vec3( .03 ), c, f ); if ( b.y > 0. && u.y > .62 ) k = mix( k, vec3( .55, .8, 1.3 ), step( u.x, b.y ) ); if ( b.z > .5 && f > .5 ) k = mix( k, vec3( .35, .65, 1.6 ), .6 ); gl_FragColor = vec4( k * bd, .72 ); }`
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.n = 0;
  }
  begin() {
    this.n = 0;
  }
  add(x, y, z, w, hp, sh, frozen) {
    if (this.n >= this.max) return;
    const j = this.n++ * 8,
      A = this.A.array;
    A[j] = x;
    A[j + 1] = y;
    A[j + 2] = z;
    A[j + 3] = w;
    A[j + 4] = hp;
    A[j + 5] = sh;
    A[j + 6] = frozen ? 1 : 0;
    A[j + 7] = 0.25 / Math.max(0.1, w);
  }
  /** kind : 2 œil barré, 3 feu rouge ; w : demi-taille, a : opacité */
  mark(x, y, z, w, a, kind = 2) {
    if (this.n >= this.max || a < 0.03) return;
    const j = this.n++ * 8,
      A = this.A.array;
    A[j] = x;
    A[j + 1] = y;
    A[j + 2] = z;
    A[j + 3] = w;
    A[j + 4] = a;
    A[j + 5] = 0;
    A[j + 6] = kind;
    A[j + 7] = 0;
  }
  end() {
    this.g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    this.A.clearUpdateRanges();
    this.A.addUpdateRange(0, this.n * 8);
    this.A.needsUpdate = true;
  }
}

// le maillage animé d'un type de soldat est construit une seule fois puis réutilisé d'une carte à l'autre
async function soldier(t) {
  const m = await loadModel(t);
  if (!m.soldier) {
    const s = (m.soldier = makeSoldierMesh(m.scene, m.mat, 170, { crew: false }));
    s.lo = s.twin(CROWD); // vivants, de loin : une carte entière peut n'envoyer qu'un seul type
    s.ld = s.twin(t === 'soldat' ? 290 : 220); // morts et morceaux, de loin : plein, les suivants passeraient au maillage de près, six fois plus lourd
    s.lo.far = s.ld.far = true;
    m.onfree = () => {
      s.lo.dispose();
      s.ld.dispose();
      s.dispose();
    };
  }
  return m;
}

export class Units {
  constructor(fx, height) {
    this.group = new THREE.Group();
    this.sol = {};
    this.fx = fx;
    this.h = height; // relief visible
    const low = height.low || height;
    this.tun = null; // tunnels de la carte et niveau de leurs bouches, connus à la première image
    this.ice = null; // carte dont l'eau est gelée
    // sol des unités : sous les buttes des tunnels, sur la glace
    this.low = (x, z) => {
      const y = (this.tun && under(this.tun, x, z)) ?? low(x, z);
      return this.ice && y < ICE && waterDist(this.ice, x, z) < 0 ? ICE : y;
    };
    this.gore = true; // sang et démembrement (réglage)
    this.onShot = null; // (x, z, nom, volume, vitesse) : sons, branché par la scène
    this.veh = new Vehicles(fx, this.low);
    this.veh.units = this;
    this.veh.onBail = (x, z, o) => this.bail(x, z, o);
    this.veh.onCrush = (x, z, r, dx, dz) => this.crush(x, z, r, dx, dz);
    this.group.add(this.veh.group);
    this.blood = new Blood(fx, this.low);
    this.group.add(this.blood.group);
    this.blood.see = (x, y, z, r) => this.seen(x, y, z, r);
    this.dead = new Corpses(this, this.blood);
    this.group.add(this.dead.junk.mesh);
    this.bars = true; // barres de vie et repères ; la scène les coupe sur l'écran titre
    this.jauge = new Bars(200);
    this.group.add(this.jauge.mesh);
    this.vifs = new Vivants(CROWD);
    this.group.add(this.vifs.mesh);
    this.nuit = 0; // carte de nuit
    this.pt = 0; // points d'écran par case au milieu de la vue du joueur, posé par la scène ; 0 : caméra de combat, écran titre
    // groupes furtifs non détectés de l'image : place moyenne et nombre d'hommes ; aucun objet créé
    this.dark = Array.from({ length: 24 }, () => ({ x: 0, y: 0, z: 0, n: 0, ax: 0, az: 0 }));
    this.darkN = 0;
    this.t = 0;
    this.firing = 0; // soldats en train de tirer
    this.cam = null; // caméra de la scène, connue à la première image dessinée
    this.planes = new Float32Array(20); // gauche, droite, bas, haut, devant
    this.eye = new Float32Array(3);
    this.rase = null; // part du décalage reprise aux aéronefs pour cette vue (voir RASE)
    this.reach = 13; // distance à la caméra sous laquelle un soldat est dessiné en détail
    this.cloth = new THREE.Color(0.1, 0.1, 0.07); // couleur des casques et des sacs perdus
    this.vo = { x: 0, y: 0, z: 0, gy: 0, dx: 0, dz: 0, vis: true, fr: false, hpf: 1, r: 1, g: 1, b: 1, world: null, dt: 0 }; // état passé aux véhicules, réutilisé
    this.st = { a: 0, b: 0, k: 0, c: 0, d: 0, k2: 0, w: 0, mask: 0, bx: 0, bz: 0, blood: 0, sd: 0, char: 0, r: 1, g: 1, b2: 1 };
  }
  /** types : ennemis présents dans le niveau ; tint : teinte de camouflage du thème */
  async load(types, tint, snow, onStep) {
    this.tint = new THREE.Color(tint);
    this.cloth.copy(this.tint).multiplyScalar(0.34);
    // sur un sol clair et chaud (sable, canyon) les tenues et les engins tirent vers l'olive et restent plus sombres que la route ; sur un sol
    // noir ils s'éclaircissent
    const d = this.fx.soil || [0.5, 0.45, 0.35],
      g = d[0] * 0.3 + d[1] * 0.59 + d[2] * 0.11,
      dark = this.fx.dustC && this.fx.dustC[0] < d[0] * 0.7 ? 1 : 0, // nuit
      hot = Math.max(0, Math.min(1, (d[0] - d[2]) * 2.2 * (g > 0.42 ? 1 : 0))) * (dark ? 0.4 : 1);
    this.soil = new THREE.Color(d[0], d[1], d[2]);
    this.nuit = dark;
    this.vifs.sol(g, dark);
    const see = (r, s, cam) => (this.cam = cam);
    // les fusiliers servent aussi d'équipages et de passagers : toujours chargés
    await Promise.all([
      this.blood.load().catch(e => console.warn('sang', e.message)),
      ...[...new Set([...types, 'soldat'])]
        .filter(t => !this.veh.sets[t] && !this.sol[t])
        .map(async t => {
          if (ENEMIES[t].soldier) {
            const m = await soldier(t).catch(() => soldier('soldat')),
              s = m.soldier;
            // les fantassins sont petits à l'écran : teinte et éclairage un peu plus clairs, liseré et brassard, pour rester lisibles sur tous les sols
            const lum = (1.95 - 1.1 * Math.min(1, g * 1.3)) * (dark ? (g < 0.27 ? 0.97 : 1.08) : 1) * (1 - 0.2 * hot);
            this.paint(m.mat, 0.72, 0, dark ? 6 : 3 - 1.2 * hot, lum, Math.max(0.85 * hot, dark && g > 0.27 ? 0.4 : 0));
            // liseré : lueur des coulées sur la cendre, clair de lune presque neutre ailleurs
            if (g < 0.27) s.look.rim.setRGB(0.62, 0.4, 0.27).multiplyScalar(dark ? 1.05 : 0.7);
            else if (dark)
              s.look.rim.setRGB(0.45, 0.5, 0.58).multiplyScalar(1.4); // de nuit, sur le bitume, c'est la lune qui dessine les hommes
            else s.look.rim.setRGB(0.52, 0.48, 0.42).multiplyScalar(1.25 - 1.15 * Math.min(1, g)); // sol clair : la silhouette sombre suffit
            s.look.band.set(0.34, 0.012, 0.01, t === 'medic' ? 0 : 1);
            this.sol[t] = s;
            for (const q of [s, s.lo, s.ld]) {
              q.begin();
              q.count = 0;
              q.mesh.onBeforeRender = see;
              this.group.add(q.mesh);
            }
          } else {
            const m = await loadModel(t).catch(() => loadModel('tank'));
            this.paint(m.mat, /boss/.test(t) ? 0.35 : 0.6, snow * 0.12, 1.7, 1 - 0.32 * hot, 0.5 * hot);
            this.veh.add(t, m);
          }
          types.includes(t) && onStep && onStep();
        })
    ]);
  }
  /** amt : force de la teinte ; fill : éclairage d'appoint ; lum : clarté ; olive : part de vert olive */
  paint(mat, amt, snow, fill = 1.7, lum = 1, olive = 0) {
    mat.defines.FURTIF = ''; // seuls les ennemis se camouflent
    mat.userData.u.uSoil.value.copy(this.soil);
    mat.userData.u.uFillAmt.value = fill;
    mat.userData.u.uTint.value.copy(this.tint).lerp(OLIVE, olive).multiplyScalar(lum);
    mat.userData.u.uTintAmt.value = amt;
    mat.userData.u.uSnow.value = snow;
  }
  altitude(e) {
    const E = e.E;
    // altitude de la simulation : elle étage les appareils d'un même groupe, et c'est là que visent les tours
    return E.fly ? (e.alt || E.alt) + Math.sin(this.t * 1.7 + e.seed * 9) * 0.05 : 0;
  }
  /** véhicule que la règle du jeu cache (son centre est sous terre) mais dont l'arrière ou l'avant est encore dans la bouche du tunnel */
  peeks(e, map) {
    const s = this.veh.sets[e.type];
    if (!s) return false;
    const rear = 0.5 - s.hull.z0 * s.scale,
      front = 0.5 + s.hull.z1 * s.scale;
    for (const h of map.paths[e.path].hid) if (e.s > h[0] && e.s < h[1] && (e.s - h[0] < rear || h[1] - e.s < front)) return true;
    return false;
  }
  /** encore dans la cale de la barge : l'homme ou l'avant de l'engin n'est pas arrivé sous le capot d'où il débouche */
  encale(e, map) {
    const c = map.paths[e.path].cale;
    if (c === undefined || e.E.fly || e.s > c) return false;
    const s = e.E.soldier ? null : this.veh.sets[e.type];
    return e.s + (s ? s.hull.z1 * s.scale : 0) < c - 0.3;
  }
  // ---------------------------------------------------------------- ce que la caméra voit
  /** pyramide de vue de l'image précédente, élargie d'un peu : la caméra bouge entre-temps */
  frustum(reel) {
    const c = this.cam,
      P = this.planes;
    if (!c) return;
    const m = VP.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).elements,
      w = c.matrixWorld.elements;
    for (let i = 0; i < 5; i++) {
      const a = i < 2 ? 0 : i < 4 ? 1 : 2,
        s = i === 4 || i & 1 ? -1 : 1;
      let l = 0;
      for (let j = 0; j < 4; j++) P[i * 4 + j] = i === 4 ? m[3 + j * 4] + m[2 + j * 4] : m[3 + j * 4] + s * m[a + j * 4];
      l = Math.hypot(P[i * 4], P[i * 4 + 1], P[i * 4 + 2]);
      for (let j = 0; j < 4; j++) P[i * 4 + j] /= l;
    }
    this.eye[0] = w[12];
    this.eye[1] = w[13];
    this.eye[2] = w[14];
    // vue plongeante seulement : au ras du sol, la caméra de combat montre chaque appareil à sa vraie place ; le passage de l'une à l'autre est doux
    const k = RASE * Math.max(0, Math.min(1, (w[9] - 0.5) / 0.15));
    this.rase = this.rase === null ? k : this.rase + (k - this.rase) * Math.min(1, reel * 4);
    this.veh.vue(this.eye, this.rase);
    const p = c.projectionMatrix.elements;
    this.blood.eye = this.eye;
    this.blood.zoom = Math.sqrt(p[5] * p[0]); // surface à l'écran : hauteur x largeur
  }
  seen(x, y, z, r) {
    if (!this.cam) return true;
    const P = this.planes;
    for (let i = 0; i < 20; i += 4) if (P[i] * x + P[i + 1] * y + P[i + 2] * z + P[i + 3] < -r) return false;
    return true;
  }
  close(x, y, z) {
    const E = this.eye,
      a = x - E[0],
      b = y - E[1],
      c = z - E[2];
    return a * a + b * b + c * c < this.reach2;
  }
  /** reel : temps vu par le joueur ; en pause (dt nul) il peut encore bouger la caméra : place des aéronefs et lumière des vivants la suivent */
  sync(world, a, dt, reel = dt) {
    this.t += dt;
    if (!this.tun)
      this.tun = world.map.tunnels.map(t => ({
        pts: Float64Array.from(t.line.flatMap(p => [p[0], p[1]])),
        box: t.box,
        y: t.ends.map(o => this.low(o.x, o.z))
      }));
    if (this.map !== world.map) {
      this.map = world.map;
      const w = world.level && world.map.water.length ? skinOf(world.level).water : null;
      this.blood.water = w ? w.kind : '';
      this.ice = w && w.kind === 'ice' ? world.map : null;
    }
    this.towers = world.towers;
    this.world = world;
    if (this.gore !== this.red) {
      // réglage changé en pleine partie : le sang déjà versé disparaît
      if (this.red && !this.gore) {
        this.blood.clear();
        this.dead.clean();
      }
      this.red = this.gore;
    }
    const t = this.t,
      L = world.enemies;
    this.frustum(reel);
    this.veh.begin();
    this.firing = 0;
    for (let i = 0; i < L.length; i++) if (!L[i].dead && L[i].an && L[i].an.shots > 0) this.firing++;
    // trop de monde au premier plan : la limite du maillage détaillé se rapproche
    let near = 0;
    for (const k in this.sol) near += this.sol[k].used;
    const far = 12.5 * soin.k; // l'allègement automatique ne le raccourcit qu'en tout dernier recours
    this.reach = near > 135 ? Math.max(4, this.reach * 0.96) : Math.min(far, this.reach * 1.01 + 0.01);
    this.reach2 = this.cam ? this.reach * this.reach : 0;
    for (const k in this.sol) {
      const s = this.sol[k];
      s.begin();
      s.lo.begin();
      s.ld.begin();
    }
    this.jauge.begin();
    this.vifs.begin(this.pt, reel);
    this.veh.discs.im.material.uniforms.jour.value.set(this.vifs.lum, this.nuit ? 0.55 : 1);
    const turn = Math.min(1, dt * 9),
      over = world.state === 'won' || world.state === 'lost';
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      if (e.dead) continue;
      let x = e.px + (e.x - e.px) * a,
        z = e.pz + (e.z - e.pz) * a;
      const E = e.E,
        yaw = Math.atan2(e.dx, e.dz),
        vis = e.vis || e.reveal > 0;
      e.ryaw = e.ryaw === undefined ? yaw : e.ryaw + wrap(yaw - e.ryaw) * turn;
      const gy = E.fly ? e.way.sol(e.s - Math.hypot(e.x - x, e.z - z)) : this.low(x, z),
        y = gy + this.altitude(e);
      let vx = 0,
        vz = 0;
      if (E.fly && this.rase) {
        const k = (this.rase * (y - gy)) / Math.max(1, this.eye[1] - y);
        x += vx = (this.eye[0] - x) * k;
        z += vz = (this.eye[2] - z) * k;
      }
      e.rx = x;
      e.ry = y;
      e.rz = z;
      if (e.hid ? E.soldier || !this.peeks(e, world.map) : this.encale(e, world.map)) continue; // dans un tunnel, au fond d'une barge
      const fr = e.stun > 0,
        hit = Math.max(0, 1 - (world.t - (e.hit ?? -9)) * 9),
        hpf = e.hp / e.max;
      const lit = E.soldier ? 0.45 : 1; // un homme touché ne clignote pas, il encaisse
      let r = 1 + hit * 0.5 * lit,
        g = 1 + hit * 0.35 * lit,
        b = 1 + hit * 0.2 * lit;
      if (e.burnT > 0) {
        r *= 1.25;
        g *= 0.8;
        b *= 0.6;
      }
      if (E.soldier) {
        const s = this.sol[e.type];
        if (!s) continue;
        if (E.stealth) {
          // non détecté : tenue fondue dans le ton du sol ; repéré, il reprend ses couleurs en un tiers de seconde
          const c = (e.camo = e.camo === undefined ? (vis ? 0 : 1) : Math.max(0, Math.min(1, e.camo + (vis ? -3 : 2) * dt)));
          if (c > 0.02) r = -c;
          if (!vis && this.bars !== false) this.shade(x, y, z);
        }
        this.walk(e, s, world, x, y, z, dt, fr, r, g, b, over);
        if (!BARS[e.type]) continue;
      } else {
        if (fr) {
          // engin en panne : à peine refroidi, ses feux s'éteignent (vehicles.js)
          r *= 0.85;
          b *= 1.1;
        }
        // en vue d'ensemble, sa peinture prend le jour comme le drap des hommes
        const l = this.vifs.clair;
        r = vis ? r * l : -1;
        g *= l;
        b *= l;
        if (e.type === 'drone' && this.bars !== false) {
          // petit et sombre : de loin, son feu rouge le signale, et une ombre douce sur la route (la sienne est trop fine pour l'écran) ; aucune en franchissant
          // une butte ou un torii
          const bas = this.low(x - vx, z - vz);
          this.vifs.add(x - vx, bas, z - vz, 0, 1, 0.8 * Math.max(0, 1 - (gy - bas) * 3), 0.2, 0.2);
          const on = (this.t * 1.1 + e.seed * 7) % 1 < 0.35 ? 1 : 0.55;
          this.jauge.mark(x, y + 0.07, z, 0.13, on * (0.12 + 0.88 * this.afar(x, y, z)), 3);
        }
        if (vis && !E.fly && !e.hid) this.assise(e, x, gy, z);
        const o = this.vo;
        o.x = x;
        o.y = y;
        o.z = z;
        o.gy = gy;
        o.dx = vx;
        o.dz = vz;
        o.vis = vis;
        o.fr = fr;
        o.hpf = hpf;
        o.r = r;
        o.g = g;
        o.b = b;
        o.world = world;
        o.dt = dt;
        this.veh.sync(e, o);
      }
      if (vis && this.bars !== false && !e.hid && !E.boss && (hpf < 0.999 || e.shield < e.shieldMax)) {
        const q = E.soldier ? null : this.veh.sets[e.type];
        this.jauge.add(
          x,
          y + (E.soldier ? e.an.k * 2.12 : q && q.hull ? q.hull.y1 * q.scale + 0.14 : 0.42),
          z,
          E.soldier ? 0.13 : 0.13 + E.r * 0.42,
          Math.max(0, hpf),
          e.shieldMax ? e.shield / e.shieldMax : 0,
          fr
        );
      }
    }
    this.blood.step(dt, world.map);
    this.dead.step(dt);
    this.veh.step(dt);
    this.veh.end();
    for (const k in this.sol) {
      const s = this.sol[k];
      this.flush(s);
      this.flush(s.lo);
      this.flush(s.ld);
    }
    if (this.darkN) this.marks(turn);
    this.jauge.end();
    this.vifs.end();
    // sang et débris nés pendant l'image : un envoi pour tous
    this.blood.flush();
    this.dead.junk.flush();
  }
  /** un furtif non détecté rejoint le groupe le plus proche */
  shade(x, y, z) {
    const L = this.dark;
    let q = null;
    for (let i = 0; i < this.darkN && !q; i++) {
      const o = L[i],
        a = o.x / o.n - x,
        b = o.z / o.n - z;
      if (a * a + b * b < 1.4) q = o;
    }
    if (!q) {
      if (this.darkN >= L.length) return;
      q = L[this.darkN++];
      q.x = q.y = q.z = q.n = 0;
    }
    q.x += x;
    q.y += y;
    q.z += z;
    q.n++;
  }
  /** 0 de près, 1 en vue d'ensemble */
  afar(x, y, z) {
    const E = this.eye,
      d = Math.sqrt((x - E[0]) ** 2 + (y - E[1]) ** 2 + (z - E[2]) ** 2);
    return Math.max(0, Math.min(1, (d - FAR[0]) / (FAR[1] - FAR[0])));
  }
  /** petit œil barré au-dessus de chaque groupe, seulement de loin (vue d'ensemble) ; il glisse quand le groupe change */
  marks(turn) {
    for (let i = 0; i < this.darkN; i++) {
      const o = this.dark[i],
        x = o.x / o.n,
        z = o.z / o.n,
        near = Math.abs(o.ax - x) + Math.abs(o.az - z) < 0.8;
      o.ax = near ? o.ax + (x - o.ax) * turn : x;
      o.az = near ? o.az + (z - o.az) * turn : z;
      const y = o.y / o.n + 0.74;
      this.jauge.mark(o.ax, y, o.az, 0.15, 0.75 * this.afar(o.ax, y, o.az));
    }
    this.darkN = 0;
  }
  flush(s) {
    s.count = s.used;
    s.update();
    s.mesh.visible = s.used > 0;
  }
  // ---------------------------------------------------------------- fantassins vivants
  /** ombre de contact d'un engin, à la taille de sa caisse */
  assise(e, x, y, z) {
    const s = this.veh.sets[e.type],
      h = s && s.hull;
    if (h) {
      const dx = Math.sin(e.ryaw),
        dz = Math.cos(e.ryaw),
        c = (h.z1 + h.z0) * 0.5 * s.scale;
      this.vifs.add(x + dx * c, y, z + dz * c, dx, dz, 1, (h.x1 - h.x0) * 0.5 * s.scale, (h.z1 - h.z0) * 0.5 * s.scale);
    }
  }
  /** échelle d'un soldat, avec sa part de hasard */
  size(type, seed) {
    return S * MAN * (BUILD[type] || 1) * (0.955 + seed * 0.09);
  }
  /** allure d'un soldat dans la foule : équipement porté, teinte de tenue, corpulence, tirage des plaies */
  guise(type, seed) {
    const q = (seed * 917.31) % 1,
      u = (seed * 53.77) % 1;
    let look = TONE * Math.floor(u * 4);
    if (type === 'soldat') look |= q < 0.17 ? OPT.rpg : q < 0.4 ? OPT.roll : q < 0.6 ? OPT.bag : q < 0.68 ? OPT.roll | OPT.bag : 0;
    else if (type === 'commando') look |= q < 0.3 ? OPT.rpg : 0;
    else if (type === 'eclaireur') look |= q < 0.35 ? OPT.bag : 0;
    return { look, wide: type === 'blinde' ? 1.04 : 0.95 + ((seed * 311.7) % 1) * 0.15, sd: Math.floor(Math.random() * 60) };
  }
  /** état d'animation d'un soldat : phase de marche, seconde pose en fondu, ressort du buste, tir */
  anim(e, s, x, z) {
    const k = this.size(e.type, e.seed);
    let base = gait(e.type, (e.speed || 0.6) / k, (e.seed * 7.3) % 1);
    if (base === 'shield' && !s.restPivots.shield) base = 'jog'; // modèle de remplacement, sans bouclier : cette allure n'y est pas calculée
    const sh = !!s.restPivots.shield,
      u = (e.seed * 31.7) % 1;
    return {
      dash: sh ? 'rush' : 'dash', // course à découvert, jusqu'au bord de la carte
      calm: sh || /walk|patrol/.test(base) ? null : u < 0.5 ? 'walk' : 'patrol', // au pas d'un char, ou retenu par ceux de devant
      halt: sh ? 'idle' : u < 0.62 ? 'kneel' : 'idle', // arrêté : genou à terre, ou debout, l'arme basse
      v: (e.v ?? e.speed ?? 0.6) || 0, // vitesse réelle, lissée (cases/s)
      rush: 0,
      cold: 0, // temps passé presque arrêté
      side: (u - 0.5) * 0.7, // au pas, chacun surveille son côté
      turn: 0,
      x,
      z,
      k,
      ...this.guise(e.type, e.seed),
      base,
      ph: e.seed * 12,
      sec: null,
      w: 0,
      ts: e.seed * 2,
      bx: 0,
      bz: 0,
      vx: 0,
      vz: 0,
      slow: 0,
      next: R(0.6, 6),
      shots: 0,
      sh: 0,
      tw: null,
      fxT: 0,
      blood: 0,
      char: 0,
      duck: 0, // jusqu'à cet instant il court plié en deux
      drip: 0,
      row: 0
    };
  }
  walk(e, s, world, x, y, z, dt, stun, r, g, b, over) {
    const a = e.an || (e.an = this.anim(e, s, x, z)),
      st = this.st,
      hpf = e.hp / e.max,
      hurt = hpf < 0.35;
    // la phase suit la distance réellement parcourue à l'écran : les pieds ne glissent pas
    let ds = Math.sqrt((x - a.x) * (x - a.x) + (z - a.z) * (z - a.z));
    if (ds > 0.6) ds = 0;
    a.x = x;
    a.z = z;
    const slow = e.speed ? 1 - (e.v ?? e.speed) / e.speed : 0;
    a.slow += (slow - a.slow) * Math.min(1, dt * 6);
    a.ts += dt;
    // vitesse mesurée à l'écran, en mètres par seconde de soldat : elle choisit l'allure ; seuils décalés à l'aller et au retour
    if (dt > 0) a.v += (Math.min(6, ds / dt) - a.v) * Math.min(1, dt * 7);
    const v = a.v / a.k,
      v0 = (e.speed || 0.6) / a.k;
    a.rush = v > v0 * (a.rush ? 1.3 : 1.5) && v > (a.dash === 'rush' ? 1.9 : 3) ? 1 : 0;
    a.cold = v < 0.3 ? a.cold + dt : 0;
    a.idle = v < (a.idle ? 1.75 : 1.55) ? 1 : 0;
    const c = CLIPS[a.base];
    if (hurt && this.gore && dt > 0 && !(e.burnT > 0) && !(e.shield > 0) && (a.drip -= ds) <= 0) {
      // blessé : il laisse une trace de sang derrière lui
      a.drip = R(0.1, 0.24);
      this.blood.stain({
        x: x + R(-0.05, 0.05),
        z: z + R(-0.05, 0.05),
        dx: e.dx,
        dz: e.dz,
        s: R(0.045, 0.095),
        c: Math.random() < 0.25 ? 11 : 14,
        a: 0.95
      });
    }
    if (!this.seen(x, y, z, 0.75)) {
      // hors champ : il marche sans être calculé
      a.ph += ds / a.k / c.stride;
      a.fire = 0;
      return;
    }
    if (over || a.rush) {
      a.fire = a.shots = 0;
      a.clip = null;
    } else this.aimFire(e, a, world, x, z, dt, stun || hurt);
    // seconde pose : étourdi, en flammes, en joue quand la partie est finie, tir, pas alourdis (barbelés, IEM), plié sous les obus, blessé, accroupi sous les balles
    const want = stun
      ? 'stun'
      : over
        ? 'aim'
        : e.burnT > 0 && hpf < 0.75
          ? 'burn'
          : a.clip
            ? a.clip
            : a.rush
              ? a.dash
              : a.cold > 0.25
                ? a.halt
                : (e.sl > 0.2 || e.empSlow > 0) && a.slow > 0.27
                  ? 'wade'
                  : this.t < a.duck && a.base !== 'shield'
                    ? 'duck'
                    : hurt
                      ? 'limp'
                      : world.t - (e.hit ?? -9) < 1.8 && a.base !== 'shield' && a.base !== 'run'
                        ? 'crouch'
                        : a.idle
                          ? a.calm
                          : null;
    if (want !== a.sec) {
      a.w -= dt * 7;
      if (a.w <= 0 || !a.sec) {
        a.w = 0;
        a.sec = want;
      }
    } else if (want) a.w = Math.min(1, a.w + dt * (want === 'stun' ? 4 : 5.5));
    const c2 = a.sec && CLIPS[a.sec],
      w = a.w * a.w * (3 - 2 * a.w),
      stride = c2 && c2.stride ? c.stride + (c2.stride - c.stride) * w : c.stride;
    // au-delà de 6 m/s un coureur allonge la foulée plus qu'il ne l'accélère
    a.ph += ds / a.k / (v > 6 ? stride * Math.min(1.25, v / 6) : stride);
    s.rows(st, a.base, ((a.ph / c.cyc) * c.count) / c.fps);
    if (c2) s.rows(st, a.sec, c2.stride ? ((a.ph / c2.cyc) * c2.count) / c2.fps : a.ts, true);
    st.w = c2 ? w : 0;
    // ressort amorti : le buste encaisse les balles et revient
    if (a.vx || a.vz || a.bx || a.bz) {
      const h = Math.min(dt, 0.05);
      a.vx += (-150 * a.bx - 15 * a.vx) * h;
      a.vz += (-150 * a.bz - 15 * a.vz) * h;
      a.bx += a.vx * h;
      a.bz += a.vz * h;
      const l = Math.sqrt(a.bx * a.bx + a.bz * a.bz);
      if (l > 0.6) {
        a.bx *= 0.6 / l;
        a.bz *= 0.6 / l;
      } else if (l < 0.002 && Math.abs(a.vx) + Math.abs(a.vz) < 0.02) a.bx = a.bz = a.vx = a.vz = 0;
    }
    st.bx = a.bx;
    st.bz = a.bz;
    st.mask = a.look | VIF;
    st.blood = this.gore ? (hurt ? Math.max(a.blood, 0.4) : a.blood) : 0;
    st.sd = a.sd;
    st.char = e.burnT > 0 ? Math.min(0.7, (a.char += dt * 0.3)) : a.char;
    st.r = r;
    st.g = g;
    st.b2 = b;
    // au pas ou à l'arrêt, il se tourne vers son côté de la route
    a.turn += ((a.sec && a.sec === a.calm ? a.side : a.sec === a.halt ? a.side * 1.6 : 0) - a.turn) * Math.min(1, dt * 3);
    const yaw = e.ryaw + a.turn + Math.sin(e.seed * 50 + this.t * 0.9) * 0.07,
      k = (a.gd = 1 + GRAND * this.vifs.loin) * a.k,
      wd = k * a.wide;
    M.compose(v3.set(x, y, z), q4.setFromAxisAngle(UP, yaw), sc.set(wd, k, wd));
    this.vifs.add(x, y, z, Math.sin(yaw), Math.cos(yaw), 1 - (e.camo || 0));
    a.row = w > 0.5 ? st.c : st.a;
    if (a.fire) this.shoot(e, a, s, world);
    const q = (this.close(x, y, z) || s.lo.used >= s.lo.maxCount) && s.used < s.maxCount ? s : s.lo;
    if (q.used < q.maxCount) q.put(q.used++, M, st);
    if (e.burnT > 0 && Math.random() < dt * 28 * this.fx.k)
      this.fx.flame(x + R(-0.06, 0.06), y + R(0.08, 0.42), z + R(-0.06, 0.06), R(0.08, 0.15), 0, 0.5, 0, 0.36);
  }
  /** de temps en temps un fusilier épaule et lâche une rafale vers la tour la plus proche, sans cesser d'avancer */
  aimFire(e, a, world, x, z, dt, stun) {
    a.fire = 0;
    if (a.shots > 0) {
      const t = a.tw;
      if (stun || a.slow > 0.5 || !world.towers.includes(t)) {
        a.shots = 0;
        a.clip = null;
        a.next = R(2, 5);
        return;
      }
      if ((a.sh -= dt) <= 0) {
        if (--a.shots > 0) {
          a.fire = 1;
          a.sh = a.shots % 4 === 1 ? R(0.28, 0.4) : R(0.085, 0.12);
        } else {
          a.clip = null;
          a.next = R(3, 9);
        }
      }
      return;
    }
    if (!SHOOTERS[e.type] || stun || a.slow > 0.5 || !world.towers.length || (e.E.stealth && !e.vis && !(e.reveal > 0))) return;
    if ((a.next -= dt) > 0) return;
    a.next = R(0.8, 2);
    // une foule tire davantage, mais jamais tout le monde à la fois
    if (this.firing > 3 + 13 * this.fx.k || Math.random() > SHOOTERS[e.type]) return;
    let q = null,
      d = 4.6;
    for (const t of world.towers) {
      const l = Math.sqrt((t.x - x) * (t.x - x) + (t.z - z) * (t.z - z));
      if (l < d && Math.abs(wrap(Math.atan2(t.x - x, t.z - z) - e.ryaw)) < ((FIRE_MAX - 4) * Math.PI) / 180) {
        d = l;
        q = t;
      }
    }
    if (!q) return;
    a.tw = q;
    a.clip = fireClip((wrap(Math.atan2(q.x - x, q.z - z) - e.ryaw) * 180) / Math.PI);
    a.shots = Math.random() < 0.5 ? 4 : 8; // le dernier compte pour la fin de rafale
    a.sh = 0.34;
    this.firing++;
  }
  shoot(e, a, s, world) {
    const t = a.tw,
      F = this.fx,
      m = s.point(a.row, 'weapon', s.restPivots.muzzle0, p3).applyMatrix4(M),
      dx = t.x - m.x,
      dz = t.z - m.z,
      l = Math.hypot(dx, dz) || 1;
    F.enemyShot(m.x, m.y, m.z, t.x + R(-0.2, 0.2), this.h(t.x, t.z) + R(0.15, 0.55), t.z + R(-0.2, 0.2), 'rifle');
    this.push(e, a, -dx / l, -dz / l, 0.7);
    this.dead.snd('enemy_rifle', m.x, m.z, 0.3, 0.1);
  }
  /** coup reçu dans la direction (dx,dz) du monde : vitesse donnée au ressort du buste */
  push(e, a, dx, dz, k) {
    const c = Math.cos(e.ryaw),
      n = Math.sin(e.ryaw);
    a.vx = Math.max(-9, Math.min(9, a.vx + (dx * c - dz * n) * k));
    a.vz = Math.max(-9, Math.min(9, a.vz + (dx * n + dz * c) * k));
  }
  /** balle reçue par un fantassin encore debout ou sur le point de tomber ; ev : évènement 'fire' (tour, x, z, crit) */
  hurt(e, ev) {
    const a = e.an;
    if (!a || e.dead || e.hid || e.rx === undefined) return;
    const t = ev.tower || {},
      w = t.type,
      fast = w === 'minigun' || w === 'gatling';
    let dx = e.rx - (t.x ?? e.rx),
      dz = e.rz - (t.z ?? e.rz - 1);
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    // chaque balle secoue ; les gerbes sont limitées (un minigun tire 60 coups par seconde)
    this.push(e, a, dx + R(-0.35, 0.35), dz + R(-0.35, 0.35), w === 'sniper' ? 7 : fast ? 1.5 : 3.4);
    if (e.shield > 0) return; // le bouclier arrête les balles : pas de sang
    a.blood = Math.min(0.75, a.blood + (fast ? 0.04 : 0.13));
    if (this.t < a.fxT || this.t < (this.fxT || 0)) return;
    a.fxT = this.t + R(0.1, 0.18);
    this.fxT = this.t + 0.018 / this.fx.k;
    const y = e.ry + R(1.05, 1.5) * a.k;
    if (this.gore) {
      this.blood.burst(e.rx, y, e.rz, dx, dz, fast ? 0.6 : 0.55, 0.8);
      if (Math.random() < 0.4) this.blood.splat(e.rx, e.rz, dx, dz, R(0.15, 0.28));
    } else this.fx.puff(e.rx, y, e.rz, 0.13, 0.42, 0.35, 0.4, 0.1);
    this.dead.snd(this.gore ? 'impact_flesh' : 'impact_dirt', e.rx, e.rz, 0.22, 0.09);
  }
  /** mort d'un ennemi : un corps, ou un engin qui éclate ; ev : évènement 'kill' {dt, w, dx, dz, pow, near} */
  kill(e, ev) {
    if (!e.E.soldier) return this.veh.kill(e, ev);
    const s = this.sol[e.type];
    if (!s || e.hid) return;
    const a = e.an || (e.an = this.anim(e, s, e.x, e.z)),
      c = CLIPS[a.base],
      stun = a.sec === 'stun' && a.w > 0.5,
      sec = a.sec && a.w > 0.5 && CLIPS[a.sec],
      pose = s.rows(
        {},
        sec ? a.sec : a.base,
        sec ? (sec.stride ? ((a.ph / sec.cyc) * sec.count) / sec.fps : a.ts) : ((a.ph / c.cyc) * c.count) / c.fps,
        true
      );
    this.dead.kill(e, ev, s, a.k, pose, stun);
    // les voisins se baissent ; sous les obus, tout le groupe plonge et vacille
    const he = ev.dt === 'he';
    this.scare(e.rx ?? e.x, e.rz ?? e.z, he ? 1.5 : 0.75, he ? 0.8 : 0.4, he ? 0.5 : 0);
  }
  /** les fantassins autour du point rentrent la tête, un sur `odds` ; p : souffle qui les fait vaciller */
  scare(x, z, r, odds, p) {
    if (!this.world) return;
    for (const e of this.world.enemies) {
      const a = e.an;
      if (!a || e.dead || e.rx === undefined) continue;
      const dx = e.rx - x,
        dz = e.rz - z;
      if (dx * dx + dz * dz > r * r || Math.random() > odds) continue;
      const d = Math.sqrt(dx * dx + dz * dz);
      a.duck = Math.max(a.duck, this.t + R(0.7, 1.9));
      if (p > 0) {
        const f = (p * 5.5 * (1 - d / r)) / (d || 1);
        this.push(e, a, dx, dz, f);
      }
    }
  }
  // ---------------------------------------------------------------- appelé par les autres modules
  /** explosion en (x,z), rayon r : relance corps et morceaux au sol, fait plonger les vivants ; p : violence 0 à 3 ; k : sorte (boom.k) */
  blast(x, z, r, p = 1, k = '') {
    if (!(r > 0) || !(p > 0)) return;
    this.scare(x, z, r + 0.6 + p * 0.55, 0.9, p);
    // les petits calibres secouent les vivants, ils ne soulèvent pas les morts
    if (k !== 'gun25' && k !== 'gau8') this.dead.blast(x, z, r, p);
    else if (Math.random() < 0.3) this.dead.blast(x, z, Math.min(r, 0.4), 0.5);
  }
  /** équipage qui saute d'un véhicule détruit ; o : { n, dx, dz, fire } */
  bail(x, z, o) {
    const s = this.sol.soldat;
    if (s) this.dead.bail(s, x, z, o);
  }
  /** passage d'une chenille ou d'une roue en (x,z) dans le sens (dx,dz) ; vrai si un corps est écrasé */
  crush(x, z, r, dx, dz) {
    return this.dead.crush(x, z, r, dx, dz);
  }
  clear() {
    this.dead.clear();
    this.blood.clear();
    this.veh.clear();
  }
  dispose() {
    this.clear();
    this.veh.dispose();
    this.blood.dispose();
    this.dead.dispose();
    for (const k in this.sol)
      for (const q of [this.sol[k], this.sol[k].lo, this.sol[k].ld]) {
        this.group.remove(q.mesh);
        q.mesh.onBeforeRender = NONE; // les maillages restent en mémoire, pas cette partie
      }
    this.jauge.g.dispose();
    this.jauge.mesh.material.dispose();
    this.vifs.dispose();
  }
}
