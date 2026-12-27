// Véhicules et aéronefs ennemis, à taille réelle (data/scale.js) : roues et chenilles animées dans le shader, suspension, essieux posés sur la route,
// tourelles qui visent et tirent, équipages visibles, dégâts progressifs, traces et ornières durables, destructions selon l'arme (tourelle arrachée,
// caisse éventrée, tonneau, camion coupé en deux, munitions qui cuisent, blindage percé, chenille cassée, vrille), épaves poussées ou contournées.
import * as THREE from '../../vendor/three.min.js';
import { vehScale } from '../data/scale.js';
import { mergeGeometries } from '../../vendor/three-addons.min.js';
import { assembly, S } from './models.js';
import { fill } from './pbr.js';
import { Batch } from './fx.js';
import { waterDist } from '../sim/map.js';
import { ENEMIES } from '../data/enemies.js';
import { TIMES } from '../data/themes.js';
import { LOD } from './vehlod.js';

const M4 = THREE.Matrix4,
  V3 = THREE.Vector3,
  Q = new M4(),
  M = new M4(),
  ZERO = new M4().makeScale(0, 0, 0),
  v3 = new V3(),
  a3 = new V3(),
  b3 = new V3(),
  c3 = new V3(),
  q4 = new THREE.Quaternion(),
  r4 = new THREE.Quaternion(),
  e3 = new THREE.Euler(),
  sc = new V3(),
  C = new THREE.Color();
const R = (a, b) => a + Math.random() * (b - a),
  clamp = (x, a, b) => (x < a ? a : x > b ? b : x),
  wrap = a => ((((a + Math.PI) % 6.2831853) + 6.2831853) % 6.2831853) - Math.PI,
  /** nombre entier de tirages pour une cadence donnée (x = cadence x dt) */
  many = x => Math.floor(x) + (Math.random() < x % 1 ? 1 : 0),
  BALL = new THREE.Sphere(),
  VIEW = new THREE.Frustum(),
  OA = {},
  OB = {},
  NOHOLE = [0, 0, 0, 0],
  LOB = [0, 0],
  SURF = -0.1, // surface de l'eau
  /** demi-longueur et demi-envergure des aéronefs, en cases */
  SPAN = { drone: [0.2, 0.2], uav: [0.57, 0.91], heli: [1.2, 1.05] },
  LINK = [0.55, 0.53, 0.5],
  G = 5.4; // pesanteur (cases/s²), un peu plus que l'échelle réelle pour que les chutes restent nerveuses

/** comportement : souplesse de caisse (pitch, roulis), rugosité ressentie, poussière */
const RIDE = {
  jeep: { soft: 1.25, roll: 0.13, bump: 1, dust: 1.1, w: 10, z: 0.22 },
  truck: { soft: 1.05, roll: 0.13, bump: 0.75, dust: 1.35, w: 7.5, z: 0.2 },
  apc: { soft: 0.95, roll: 0.09, bump: 0.6, dust: 1.2, w: 9, z: 0.26 },
  jammer: { soft: 0.95, roll: 0.09, bump: 0.6, dust: 1.1, w: 9, z: 0.26 },
  tank: { soft: 1.15, roll: 0.07, bump: 0.42, dust: 1.45, w: 8.5, z: 0.24 },
  heavy: { soft: 1.2, roll: 0.06, bump: 0.36, dust: 1.6, w: 7.5, z: 0.24 },
  repair: { soft: 1.05, roll: 0.07, bump: 0.45, dust: 1.35, w: 8.5, z: 0.24 },
  boss: { soft: 0.7, roll: 0.05, bump: 0.22, dust: 2.4, w: 5.5, z: 0.3 }
};
/**
 * Armes de bord (tir purement visuel). k : calibre ; mz : bouches ; rng : portée (cases) ; turn : vitesse de pointage (rad/s) ;
 * n : coups par rafale ; gap : intervalle ; wait : pause ; ty : tourelle qui porte l'arme ; fix : arme de fuselage ; kick : recul de caisse
 */
const HIT = /cannon|rail|missile|javelin|mortar|mlrs|mine|strike|cruise|a10|ac130|drone/, // projectile lourd ou explosif
  HUGE = /strike|cruise|ac130|mlrs/, // charges qui pulvérisent
  PIERCE = /cannon|rail|javelin|a10/; // flèches et charges creuses : percent le blindage
const GUNS = {
  jeep: [{ k: 'mg', mz: ['muzzle0'], rng: 3.8, turn: 5, n: [5, 10], gap: 0.085, wait: [1.1, 2.6], ty: 0, kick: 0.05, rec: 0.05 }],
  truck: [
    { k: 'mg', mz: ['muzzle0'], rng: 3.8, turn: 4, n: [5, 10], gap: 0.09, wait: [1.4, 3], ty: 0, kick: 0.02, rec: 0.03 },
    // les passagers tirent par-dessus les ridelles
    { k: 'rifle', mz: [2, 7, 4, 9, 3, 8, 5, 10].map(i => 'eject' + i), rng: 3.4, fix: 4, n: [3, 7], gap: 0.13, wait: [0.6, 2] }
  ],
  apc: [{ k: 'mg', mz: ['muzzle0'], rng: 4.2, turn: 2.6, n: [4, 8], gap: 0.12, wait: [1.6, 3.4], ty: 0, kick: 0.09, rec: 0.14 }],
  tank: [{ k: 'cannon', mz: ['muzzle0'], rng: 5, turn: 1.25, n: [1, 1], gap: 1, wait: [5, 8], ty: 0, kick: 1, rec: 0.62 }],
  heavy: [{ k: 'cannon', mz: ['muzzle0'], rng: 5.4, turn: 1, n: [1, 1], gap: 1, wait: [5, 8], ty: 0, kick: 0.95, rec: 0.75 }],
  heli: [{ k: 'mg', mz: ['muzzle2'], rng: 4.4, fix: 0.75, n: [6, 12], gap: 0.075, wait: [1.6, 3.2] }],
  boss_tank: [
    { k: 'cannon', mz: ['muzzle0', 'muzzle1'], rng: 6, turn: 0.8, n: [2, 2], gap: 0.42, wait: [3.6, 5.5], ty: 0, kick: 0.6, rec: 0.9 },
    { k: 'mg', mz: ['muzzle2', 'muzzle3'], rng: 4.5, ty: 0, n: [6, 12], gap: 0.09, wait: [1.5, 3] }
  ],
  boss_train: [
    { k: 'cannon', mz: ['muzzle0', 'muzzle1'], rng: 6, turn: 0.8, n: [2, 2], gap: 0.35, wait: [4, 6], ty: 0, kick: 0.5, rec: 0.8 },
    { k: 'mg', mz: ['muzzle2'], rng: 5, turn: 2.4, n: [8, 16], gap: 0.07, wait: [1.4, 2.8], ty: 1 },
    { k: 'mg', mz: ['muzzle3', 'muzzle4'], rng: 5, turn: 1.4, n: [4, 6], gap: 0.2, wait: [4, 7], ty: 2 }
  ],
  boss_heli: [{ k: 'mg', mz: ['muzzle0', 'muzzle1'], rng: 5.5, turn: 2.4, n: [8, 18], gap: 0.06, wait: [1.2, 2.6], ty: 0 }]
};

/** phares : demi-écart et hauteur (m) */
const LAMP = {
  jeep: [0.72, 0.95],
  truck: [0.92, 1.05],
  apc: [1.05, 1.4],
  jammer: [1.05, 1.4],
  tank: [1.25, 1.2],
  heavy: [1.35, 1.25],
  repair: [1.15, 1.2],
  boss: [1.7, 1.5]
};
/** compartiment moteur à l'avant */
const ENGINE = { jeep: [0, 1.15, 1.6], truck: [0, 1.75, 2.6] };

// ================================================================== analyse des modèles
/** listes d'index de vehlod.js : écarts successifs, en octets de 7 bits, le tout en base64 */
function words(s) {
  const b = atob(s),
    o = [];
  let l = 0;
  for (let i = 0; i < b.length;) {
    let d = 0,
      k = 0,
      c;
    do {
      c = b.charCodeAt(i++);
      d |= (c & 127) << k;
      k += 7;
    } while (c > 127);
    o.push((l += d & 1 ? -((d + 1) >> 1) : d >> 1));
  }
  return o;
}
/** composantes connexes d'une géométrie (sommets soudés par position) : boîtes et listes de sommets */
function islands(geo) {
  const p = geo.attributes.position,
    n = p.count,
    par = new Int32Array(n),
    ix = geo.index.array,
    at = new Map();
  for (let i = 0; i < n; i++) par[i] = i;
  const f = i => {
    while (par[i] !== i) i = par[i] = par[par[i]];
    return i;
  };
  for (let i = 0; i < n; i++) {
    const k = ((Math.round(p.getX(i) * 1e3) + 2e4) * 4e4 + Math.round(p.getY(i) * 1e3) + 2e4) * 4e4 + Math.round(p.getZ(i) * 1e3) + 2e4,
      o = at.get(k);
    if (o === undefined) at.set(k, i);
    else par[f(i)] = f(o);
  }
  for (let i = 0; i < ix.length; i += 3) {
    par[f(ix[i])] = f(ix[i + 1]);
    par[f(ix[i + 1])] = f(ix[i + 2]);
  }
  const L = new Map();
  for (let i = 0; i < n; i++) {
    const r = f(i);
    let c = L.get(r);
    if (!c) L.set(r, (c = { v: [], x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 }));
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    c.v.push(i);
    c.x0 = Math.min(c.x0, x);
    c.x1 = Math.max(c.x1, x);
    c.y0 = Math.min(c.y0, y);
    c.y1 = Math.max(c.y1, y);
    c.z0 = Math.min(c.z0, z);
    c.z1 = Math.max(c.z1, z);
  }
  for (const c of L.values()) {
    c.x = (c.x0 + c.x1) / 2;
    c.y = (c.y0 + c.y1) / 2;
    c.z = (c.z0 + c.z1) / 2;
    c.sx = c.x1 - c.x0;
    c.sy = c.y1 - c.y0;
    c.sz = c.z1 - c.z0;
  }
  return [...L.values()];
}
/** boîte de la masse principale (sans antennes ni canons fins) */
function bulk(L) {
  const b = { x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 };
  for (const c of L) {
    const d = [c.sx, c.sy, c.sz].sort((a, q) => a - q);
    if (d[0] < 0.08 || d[1] < 0.3) continue;
    for (const k of ['x0', 'y0', 'z0']) b[k] = Math.min(b[k], c[k]);
    for (const k of ['x1', 'y1', 'z1']) b[k] = Math.max(b[k], c[k]);
  }
  return b.x0 > 1e8 ? null : b;
}
/**
 * Pose sur chaque sommet l'attribut aW lu par le shader :
 *   w > 0 : roue, (x,y,z) = centre, rayon = w mod 10, w div 10 = part de braquage (0 à 9) ;
 *   w = 0 : caisse suspendue ; -50 < w < 0 : maillon de chenille, (x,y) = déplacement (y,z) jusqu'au maillon suivant, -w = pas ;
 *   -95, -96 : homme d'équipage (pièce rigide, caisse), x = numéro ; il disparaît quand il a sauté ;
 *   -97 : bande de chenille (non suspendue) ; -98 : tube de canon qui recule ou s'abaisse (xyz : tourillon) ; -99 : pièce rigide ; -100 : rotor.
 * crew : positions des hommes (points « eject » du modèle) dans le repère de la pièce.
 */
function rig(geo, body, ground, muzzle, rotor, crew, lod) {
  if (geo.userData.rig) return geo.userData.rig;
  const p = geo.attributes.position,
    A = new Float32Array(p.count * 4),
    L = islands(geo),
    out = { aW: new THREE.BufferAttribute(A, 4), wheels: [], belts: [], box: bulk(L) },
    put = (c, x, y, z, w) => {
      for (const i of c.v) A.set([x, y, z, w], i * 4);
      c.used = true;
    };
  if (!body) for (let i = 0; i < p.count; i++) A[i * 4 + 3] = rotor ? -100 : -99;
  if (crew.length) {
    const reach = crew.length > 4 ? 0.54 : 0.42;
    for (const c of L) {
      const d = [c.sx, c.sy, c.sz].sort((a, q) => a - q);
      if (d[2] > 0.95 || (d[0] < 0.09 && d[1] > 0.4)) continue; // banc, trappe
      let b = null,
        m = reach;
      for (const o of crew) {
        const l = Math.hypot(c.x - o.x, c.z - o.z);
        if (l < m && Math.abs(c.y - o.y) < 1.2) {
          m = l;
          b = o;
        }
      }
      if (b) put(c, b.i + 1, 0, 0, body ? -96 : -95);
    }
  }
  if (body && ground) {
    // --- roues, barbotins, galets : ronds dans le plan YZ, près du sol, symétriques
    const round = c => {
      const d = Math.max(c.sy, c.sz);
      if (d < 0.28 || d > 1.7 || Math.abs(c.sy - c.sz) > 0.13 * d || c.sx > d * 1.15 || Math.abs(c.x) < 0.35 || c.y0 > 0.62 || c.v.length < 30)
        return null;
      let best = null;
      for (const cy of [c.y, c.y1 - c.sz / 2, c.y0 + c.sz / 2]) {
        // une roue écrasée au sol ou cachée en partie : on garde le centre qui l'arrondit le mieux
        let m = 0;
        for (const i of c.v) m = Math.max(m, Math.hypot(p.getY(i) - cy, p.getZ(i) - c.z));
        if (!best || m < best.r - 0.004) best = { y: cy, r: m };
      }
      return best.r < 0.57 * d ? { x: c.x, y: best.y, z: c.z, r: d / 2, sx: c.sx, c } : null;
    };
    const W = L.map(round).filter(Boolean);
    out.wheels = W.filter(a => W.some(b => Math.abs(a.x + b.x) < 0.06 && Math.abs(a.z - b.z) < 0.06));
    // --- bandes de chenille et maillons
    out.belts = L.filter(c => c.sz > 3 && c.sx > 0.3 && c.sx < 1.3 && Math.abs(c.x) > 0.7 && c.y0 < 0.12 && c.sy > 0.7 && c.sy < 1.6);
    for (const b of out.belts) {
      put(b, 0, 0, 0, -97);
      const K = new Map();
      for (const c of L) {
        if (c.used || c.v.length > 44 || c.sx < b.sx * 0.38 || Math.min(c.sy, c.sz) > 0.24 || Math.max(c.sy, c.sz) > 0.36) continue;
        if (c.x0 < b.x0 - 0.12 || c.x1 > b.x1 + 0.12 || c.y0 < b.y0 - 0.12 || c.y1 > b.y1 + 0.14 || c.z0 < b.z0 - 0.14 || c.z1 > b.z1 + 0.14)
          continue;
        const k = Math.round(c.x * 8);
        if (!K.has(k)) K.set(k, []);
        K.get(k).push(c);
      }
      for (const l of K.values()) {
        if (l.length < 6) continue;
        l.sort((c, d) => Math.atan2(d.y - b.y, d.z - b.z) - Math.atan2(c.y - b.y, c.z - b.z)); // sens de défilement en marche avant
        // orientation de chaque patin : axe principal dans le plan YZ
        for (const c of l) {
          let yy = 0,
            zz = 0,
            yz = 0;
          for (const i of c.v) {
            const y = p.getY(i) - c.y,
              z = p.getZ(i) - c.z;
            yy += y * y;
            zz += z * z;
            yz += y * z;
          }
          c.a = 0.5 * Math.atan2(2 * yz, zz - yy);
        }
        const gaps = l.map((c, i) => Math.hypot(l[(i + 1) % l.length].y - c.y, l[(i + 1) % l.length].z - c.z)),
          pitch = [...gaps].sort((a, d) => a - d)[gaps.length >> 1];
        let last = null;
        l.forEach((c, i) => {
          const d = l[(i + 1) % l.length];
          let m = { y: d.y - c.y, z: d.z - c.z, a: ((d.a - c.a + 4.712389) % Math.PI) - Math.PI / 2 };
          if (gaps[i] > pitch * 1.7) m = last || { y: 0, z: 0, a: 0 }; // le maillon suivant est caché sous la caisse
          last = m;
          const co = Math.cos(m.a),
            si = Math.sin(m.a);
          for (const v of c.v) {
            const y = p.getY(v) - c.y,
              z = p.getZ(v) - c.z;
            A.set([si * z + co * y - y + m.y, co * z - si * y - z + m.z, 0, -pitch], v * 4);
          }
          c.used = true;
        });
      }
    }
    // --- pose des roues ; braquage des essieux avant des engins à roues
    const Z = [...new Set(out.wheels.map(w => Math.round(w.z * 4) / 4))].sort((a, b) => b - a);
    const n = Z.length,
      steer = z => {
        if (out.belts.length || body === 2) return 0; // seuls les essieux de la cabine braquent
        const i = Z.indexOf(Math.round(z * 4) / 4);
        return i === 0 ? 9 : n >= 4 && i === 1 ? 6 : n >= 7 && i === 2 ? 3 : 0;
      };
    for (const w of out.wheels) {
      const k = w.r + 10 * steer(w.z);
      put(w.c, w.x, w.y, w.z, k);
      // moyeux et boulons : petites pièces contenues dans le cylindre de la roue
      for (const c of L) {
        if (c.used || c.x0 < w.x - w.sx / 2 - 0.14 || c.x1 > w.x + w.sx / 2 + 0.14) continue;
        const a = Math.max(Math.abs(c.y0 - w.y), Math.abs(c.y1 - w.y)),
          b = Math.max(Math.abs(c.z0 - w.z), Math.abs(c.z1 - w.z));
        if (Math.hypot(a, b) < w.r * 1.02) put(c, w.x, w.y, w.z, k);
      }
    }
  }
  if (muzzle) {
    // --- tube du canon : pièces coaxiales à la bouche ; seul le tube recule
    const near = c => Math.abs(c.x - muzzle.x) < 0.2 && Math.abs(c.y - muzzle.y) < 0.2 && c.sx < 0.55 && c.sy < 0.55 && c.z1 < muzzle.z + 0.3,
      m = L.filter(near).reduce((a, c) => (!a || c.sz > a.sz ? c : a), null);
    if (m && m.sz > 1.2) for (const c of L) if (near(c) && c.z0 > m.z0 - 0.03) put(c, 0, m.y, m.z0, -98);
  }
  // --- niveau de détail : grandes pièces d'abord dans l'index ; vues de loin, les petites (moins de 2 pixels) ne sont plus dessinées,
  // et les moyennes ne portent plus d'ombre
  const ix = geo.index.array,
    n0 = ix.length,
    small = new Uint8Array(p.count),
    area = L.map(c => {
      const d = [c.sx, c.sy, c.sz].sort((a, q) => q - a);
      return d[0] * d[1];
    }),
    mid = Math.min(0.5, 0.2 * Math.max(...area));
  L.forEach((c, k) => {
    const s = area[k] < 0.07 ? 2 : area[k] < mid ? 1 : 0;
    if (s) for (const i of c.v) small[i] = s;
  });
  // maillage lointain calculé d'avance (vehlod.js), rangé à la suite dans le même index ; il ne vaut que pour ce modèle précis
  const far = lod && lod.n === p.count ? [words(lod.far), words(lod.sh)] : null,
    o = new (p.count > 65535 ? Uint32Array : Uint16Array)(n0 + (far ? far[0].length + far[1].length : 0));
  let n = 0;
  for (const s of [0, 1, 2]) {
    for (let i = 0; i < ix.length; i += 3)
      if (small[ix[i]] === s) {
        o[n++] = ix[i];
        o[n++] = ix[i + 1];
        o[n++] = ix[i + 2];
      }
    if (!s) out.sh = [0, n];
    if (s < 2) out.far = [0, n];
  }
  if (far) {
    o.set(far[0], n0);
    o.set(far[1], n0 + far[0].length);
    out.far = [n0, far[0].length];
    out.sh = [n0 + far[0].length, far[1].length];
  }
  out.n = n0;
  out.index = new THREE.BufferAttribute(o, 1);
  return (geo.userData.rig = out);
}

// ================================================================== matériau
/**
 * Attributs par véhicule : iI (distance, braquage, tangage, roulis), iJ (pilonnement, suie, braises, graine), iK (roues perdues, tôle froissée, recul ou, négatif, tube abaissé en rad),
 * iL (équipage parti, côté de chenille cassée, métal en fusion au bord du trou ou, négatif, rouille de l'épave refroidie), iH (trou : centre, rayon en m)
 */
const VERT = `attribute vec4 aW, iI, iJ; attribute vec3 iK, iL;
  void vh( inout vec3 p, inout vec3 n ) {
    float w = aW.w;
    if ( w < -94.5 && w > -96.5 ) { if ( iL.x > 0. && fract( aW.x * .618 + iJ.w * 7. ) < iL.x ) { p = vec3( 0. ); return; } if ( w < -95.5 ) w = 0.; }
    if ( w > 0. ) {
      float k = floor( w * .1 ), r = w - 10. * k, a = iI.x / r, c = cos( a ), s = sin( a ); vec3 q = p - aW.xyz;
      q = vec3( q.x, c * q.y - s * q.z, s * q.y + c * q.z ); n = vec3( n.x, c * n.y - s * n.z, s * n.y + c * n.z );
      if ( k > 0. ) { a = iI.y * k / 9.; c = cos( a ); s = sin( a ); q = vec3( c * q.x + s * q.z, q.y, c * q.z - s * q.x ); n = vec3( c * n.x + s * n.z, n.y, c * n.z - s * n.x ); }
      a = fract( sin( dot( aW.xz, vec2( 12.9898, 78.233 ) ) + iJ.w * 40. ) * 43758.5453 );
      if ( iK.x > 0. && a < iK.x ) q *= 0.;
      // épave : pneus à plat
      if ( iK.y > 0. && r > .3 && w > 0. ) { float m = min( 1., 1.1 - .42 * a ); q.y = max( q.y, - r * m ) - r * ( 1. - m ); q.x *= 1. + .35 * ( 1. - m ); }
      p = aW.xyz + q;
    } else if ( w == 0. ) {
      vec3 o = vec3( iI.z, 0., iI.w ); p += cross( o, p - vec3( 0., .6, 0. ) ); p.y += iJ.x; n += cross( o, n );
    } else if ( w > -50. ) p.yz += aW.xy * fract( iI.x / -w );
    else if ( w > -98.5 && w < -97.5 ) {
      if ( iK.z < 0. ) { float c = cos( iK.z ), s = - sin( iK.z ); vec2 q = p.yz - aW.yz; p.yz = aW.yz + vec2( c * q.x - s * q.y, s * q.x + c * q.y ); n.yz = vec2( c * n.y - s * n.z, s * n.y + c * n.z ); }
      else p.z -= iK.z;
    }
    if ( iL.y != 0. && w < 0. && ( w > -50. || w == -97. ) && p.x * iL.y > 0. ) { p = vec3( 0. ); return; }
    if ( iK.y > 0. && w > -98.5 && w < .001 && w != -98. ) p += sin( p.yzx * 2.1 + iJ.w * 23. + 1.7 * sin( p.zxy * 3.7 + iJ.w * 11. ) ) * iK.y;
  }`;
/** ajoute roues, suspension, trous, suie et braises au matériau PBR du modèle (à la suite de patchPBR) */
function patch(mat) {
  if (mat.userData.vh) return;
  const f = mat.onBeforeCompile,
    key = mat.customProgramCacheKey;
  // une caisse trouée laisse voir l'intérieur des tôles d'en face
  mat.side = THREE.DoubleSide;
  mat.shadowSide = THREE.BackSide;
  mat.onBeforeCompile = function (sh, r) {
    f && f.call(this, sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 iH; varying vec4 vJ, vO, vH; varying float vL;\n' + VERT)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 vhP = position; vh( vhP, objectNormal );')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed = vhP; vO = vec4( position, aW.w < -99.5 ? iK.z : aW.w < -94.5 && aW.w > -96.5 ? -1. : 0. ); vJ = vec4( iJ.yzw, iK.y ); vL = iL.z; vH = vec4( position - iH.xyz, aW.w > -97.5 && aW.w != -95. ? iH.w : 0. );`
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec4 vJ, vO, vH; varying float vL; float vhS = 0., vhN = .5, vhR = 0.;
        float vhA( vec3 p ) { p = fract( p * .3183099 + .1 ); p *= 17.; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
        float vhV( vec3 x ) { vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3. - 2. * f );
          return mix( mix( mix( vhA( i ), vhA( i + vec3( 1., 0., 0. ) ), f.x ), mix( vhA( i + vec3( 0., 1., 0. ) ), vhA( i + vec3( 1., 1., 0. ) ), f.x ), f.y ),
            mix( mix( vhA( i + vec3( 0., 0., 1. ) ), vhA( i + vec3( 1., 0., 1. ) ), f.x ), mix( vhA( i + vec3( 0., 1., 1. ) ), vhA( i + vec3( 1. ) ), f.x ), f.y ), f.z ); }`
      )
      .replace(
        '#include <alphamap_fragment>',
        `#include <alphamap_fragment>
        // pales en rotation : trame à demi transparente, le disque flou fait le reste
        if ( vO.w > .5 && dot( vO.xyz, vO.xyz ) > .12 && ( vO.w > .75 || mod( floor( gl_FragCoord.x ) + floor( gl_FragCoord.y ), 2. ) > .5 ) ) discard;
        // équipage et passagers : même drap et même clarté que l'infanterie à pied
        if ( vO.w < -.5 ) diffuseColor.rgb = diffuseColor.rgb * 1.5 + uTint * .13;
        // caisse éventrée ou percée : bords déchiquetés
        if ( vH.w > .01 ) { float d = length( vH.xyz ) / vH.w + ( vhV( vO.xyz * 2.3 + vJ.z * 17. ) * .62 + vhV( vO.xyz * 7.1 ) * .38 - .5 ) * 1.05; if ( d < .72 ) discard; vhR = 1. - smoothstep( .74, 1.45, d ); }
        if ( vJ.x > .004 ) {
          vec3 q = vO.xyz + vJ.z * 31.; vhN = vhV( q * 1.5 ) * .62 + vhV( q * 5.1 ) * .38;
          vhS = smoothstep( .8 - vJ.x * .92, 1.02 - vJ.x * .8, vhN );
          // impacts : trou noir cerclé de métal à nu
          vec3 g = q * 2.6, ic = floor( g ); float h = vhA( ic );
          if ( h < vJ.x * .55 ) { float d = length( g - ic - .3 - .4 * vec3( fract( h * 71. ), fract( h * 173. ), fract( h * 311. ) ) ); d += ( vhV( q * 11. ) - .5 ) * .14; diffuseColor.rgb = mix( diffuseColor.rgb, vec3( .3, .29, .27 ), ( 1. - smoothstep( .24, .29, d ) ) * .55 * step( vJ.w, .001 ) ); vhS = max( vhS, ( 1. - smoothstep( .15, .24, d ) ) ); }
          vhS = max( vhS, vhR ); float a = vhV( q * 5.7 ) * .7 + vhN * .4;
          vec3 burnt = mix( vec3( .014, .013, .012 ), vec3( .062, .04, .029 ), smoothstep( .4, .85, a ) * step( .001, vJ.w ) );
          // épave refroidie : la peinture a brûlé, le métal rouille sous la cendre
          if ( vL < 0. ) { float c = vhV( q * vec3( .9, .55, .9 ) ), e = vhV( q * vec3( 9., 1.4, 9. ) );
            burnt = mix( burnt, mix( mix( vec3( .03, .021, .017 ), vec3( .1, .046, .023 ), smoothstep( .3, .75, c * .7 + e * .3 ) ), vec3( .105, .092, .08 ), smoothstep( .62, 1., c * .45 + a * .55 ) * .6 ), -vL * .9 ); }
          diffuseColor.rgb = mix( diffuseColor.rgb, burnt, vhS * .94 );
        }
        if ( ! gl_FrontFacing ) { vhS = 1.; diffuseColor.rgb = vec3( .011, .010, .009 ) + vec3( .036, .021, .014 ) * max( 0., -vL ) * vhV( vO.xyz * 4. ); }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        roughnessFactor = mix( roughnessFactor, .92, vhS ); metalnessFactor *= 1. - vhS * .85;
        // dessous de caisse d'une épave retournée : l'occlusion cuite dans la texture le laisserait tout noir en plein jour
        if ( vJ.w > 0. ) totalEmissiveRadiance += diffuseColor.rgb * vhS * .4 * ( 1. - smoothstep( .5, 1.2, vO.y ) );
        if ( vJ.y > .01 ) { float q = vhV( vO.xyz * 7. + vJ.z * 11. ); totalEmissiveRadiance += vec3( 2.6, .42, .04 ) * vJ.y * vJ.y * smoothstep( .69, .92, vhN + vJ.y * .09 ) * smoothstep( .3, .8, q );
          // le feu éclaire l'intérieur par le trou
          if ( vH.w > .01 && ! gl_FrontFacing ) totalEmissiveRadiance += vec3( 1.5, .4, .06 ) * vJ.y * q; }
        if ( vhR > 0. && vL > .01 ) totalEmissiveRadiance += mix( vec3( 3.4, .5, .04 ), vec3( 8., 4.4, 1.6 ), vL * vhR ) * vL * smoothstep( .35, .95, vhR );`
      );
  };
  mat.customProgramCacheKey = () => (key ? key.call(mat) : '') + '|vh3';
  mat.userData.vh = true;
  mat.needsUpdate = true;
}
let depth = null; // ombres : mêmes déplacements de sommets
function depthMat() {
  if (depth) return depth;
  depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 vhn = vec3( 0., 1., 0. ); vh( transformed, vhn );');
  };
  depth.customProgramCacheKey = () => 'vhdepth';
  return depth;
}

// ================================================================== lot d'un type de véhicule
const T_SPIN = 1,
  T_TAIL = 2,
  T_PROP = 3,
  T_TUR = 4,
  T_DISH = 5,
  T_REC = 6;
const kindOf = n =>
  n === 'rotor2y'
    ? T_PROP
    : n === 'rotor2'
      ? T_TAIL
      : n.startsWith('rotor')
        ? T_SPIN
        : n.startsWith('turret')
          ? T_TUR
          : n.startsWith('dish')
            ? T_DISH
            : n.startsWith('recoil')
              ? T_REC
              : 0;

/** matière des voyants, copiée pour les véhicules : commune avec des objets sans instances, elle changerait de programme deux fois par image */
const FEUX = new WeakMap(), // une matière rendue avec son modèle emporte sa copie et ses images
  feu = m => FEUX.get(m) || FEUX.set(m, m.clone()).get(m);

/** nombres par véhicule dans le tampon commun de VehicleSet */
const PAS = 21;
class VehicleSet {
  constructor(type, model, max, discs) {
    this.type = type;
    this.asm = assembly(model, 1);
    this.max = max;
    this.discs = discs;
    this.group = new THREE.Group();
    this.ims = [];
    this.geos = [];
    this.scale = S * vehScale(type);
    this.mat = model.mat;
    const E = ENEMIES[type] || { r: 0.45 },
      P = this.asm.parts,
      // attributs par véhicule, communs à toutes ses pièces (voir VERT), entrelacés dans un seul tampon : un seul envoi par image
      lot = (this.lot = new THREE.InstancedInterleavedBuffer(new Float32Array(max * PAS), PAS, 1)),
      at = (o, s) => new THREE.InterleavedBufferAttribute(lot, s, o);
    lot.setUsage(THREE.DynamicDrawUsage);
    this.iI = at(0, 4);
    this.iJ = at(4, 4);
    this.iK = at(8, 3);
    this.iL = at(11, 3);
    this.iH = at(14, 4);
    this.iT = at(18, 3); // teinte
    const mz = this.asm.pts.muzzle0,
      // hommes visibles : un point « ejectN » par homme, sur la poitrine
      men = Object.keys(this.asm.pts)
        .filter(k => /^eject/.test(k))
        .map(k => ({ i: +k.slice(5), part: this.asm.pts[k].part, x: this.asm.pts[k].pos.x, y: this.asm.pts[k].pos.y, z: this.asm.pts[k].pos.z }));
    this.men = men;
    this.rear = P.findIndex(p => p.name === 'pitch'); // moitié arrière d'un camion, détachable
    this.rigs = [];
    P.forEach((p, i) => {
      p.kind = kindOf(p.name);
      p.hull = i === 0 ? 1 : i === this.rear ? 2 : 0;
      p.num = +(p.name.match(/\d+/)?.[0] || 1);
      for (const m of p.meshes) {
        const std = m.mat.isMeshStandardMaterial === true;
        let geo = m.geo;
        if (std) {
          patch(m.mat);
          const r = rig(
            m.geo,
            p.hull,
            !E.fly,
            p.kind === T_TUR && mz && mz.part === i && type !== 'truck' ? mz.pos : null,
            p.kind && p.kind <= T_PROP,
            men.filter(o => o.part === i),
            LOD[type] && LOD[type][i]
          );
          this.rigs[i] = r;
          geo = new THREE.BufferGeometry();
          geo.setIndex(r.index);
          geo.userData.near = [0, r.n];
          geo.userData.far = r.far;
          geo.userData.sh = r.sh || r.far;
          geo.setDrawRange(0, r.n);
          for (const k in m.geo.attributes) geo.setAttribute(k, m.geo.attributes[k]);
          geo.setAttribute('aW', r.aW);
          geo.setAttribute('iI', this.iI);
          geo.setAttribute('iJ', this.iJ);
          geo.setAttribute('iK', this.iK);
          geo.setAttribute('iL', this.iL);
          geo.setAttribute('iH', this.iH);
          this.geos.push(geo);
        }
        const im = new THREE.InstancedMesh(geo, std ? m.mat : feu(m.mat), max);
        im.count = 0;
        im.frustumCulled = false;
        im.castShadow = im.receiveShadow = std;
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        if (std) {
          im.customDepthMaterial = depthMat();
          const u = geo.userData;
          im.onBeforeShadow = () => geo.setDrawRange(...(this.far ? u.sh : u.far));
          im.onAfterShadow = () => geo.setDrawRange(...(this.far ? u.far : u.near));
          im.onBeforeRender = (r, sc, cam) => (this.cam = cam); // sert à écarter ce qui sort du champ
          im.instanceColor = this.iT;
        }
        this.ims.push({ im, p: i, std });
        this.group.add(im);
      }
      // disque flou des rotors
      if (p.kind && p.kind <= T_PROP && p.meshes[0]) {
        const g = p.meshes[0].geo;
        g.computeBoundingBox();
        const b = g.boundingBox;
        p.disc =
          p.kind === T_SPIN
            ? { r: Math.max(b.max.x, -b.min.x, b.max.z, -b.min.z), y: (b.max.y + b.min.y) / 2 }
            : p.kind === T_TAIL
              ? { r: Math.max(b.max.y, b.max.z), y: 0 }
              : { r: Math.max(b.max.x, b.max.y), y: 0 };
      }
    });
    this.wm = P.map(() => new M4());
    this.up = new M4(); // caisse suspendue
    this.n = 0;
    const r = this.rigs[0];
    if (this.rear > 0) {
      // le camion est d'un seul tenant tant qu'il roule : boîte et roues réunies
      const q = this.rigs[this.rear];
      this.front = r.box0 || (r.box0 = r.box);
      this.tail = q.box;
      r.wheels.push(...q.wheels.filter(o => !r.wheels.includes(o)));
      r.box = {};
      for (const k of ['x0', 'y0', 'z0']) r.box[k] = Math.min(this.front[k], q.box[k]);
      for (const k of ['x1', 'y1', 'z1']) r.box[k] = Math.max(this.front[k], q.box[k]);
    }
    const hb = r.box || { x0: -0.5, x1: 0.5, y0: -0.3, y1: 0.3, z0: -0.5, z1: 0.5 };
    this.hull = hb;
    this.wheels = r.wheels;
    this.belts = r.belts;
    // voies : écartement et largeur des traces, essieux extrêmes
    const w = r.wheels,
      B = r.belts[0];
    this.tread = B
      ? { x: Math.abs(B.x), w: B.sx, z0: B.z0 * 0.72, z1: B.z1 * 0.72, k: 0 }
      : w.length
        ? {
            x: Math.max(...w.map(o => Math.abs(o.x))),
            w: Math.max(...w.map(o => o.sx)),
            z0: Math.min(...w.map(o => o.z)),
            z1: Math.max(...w.map(o => o.z)),
            k: 1
          }
        : null;
    this.wr = w.length ? Math.max(...w.map(o => o.r)) : 0;
    this.len = (hb.z1 - hb.z0) * this.scale;
    this.hl = this.len / 2; // demi-longueur et demi-largeur de caisse, en cases
    this.hw = Math.min(hb.x1, 2.1) * this.scale;
    // points d'appui sur la route : essieux extrêmes, ou bouts du train de chenilles
    this.fwd = this.tread ? this.tread.z1 * this.scale : this.hl * 0.7;
    this.aft = this.tread ? -this.tread.z0 * this.scale : this.hl * 0.7;
    if (this.belts.length) {
      this.fwd = Math.max(0.2, Math.max(...this.belts.map(b => b.z1)) * 0.72 * this.scale);
      this.aft = Math.max(0.2, -Math.min(...this.belts.map(b => b.z0)) * 0.72 * this.scale);
    }
    this.tur = P.findIndex(p => p.kind === T_TUR || p.kind === T_DISH);
    // foyers d'incendie de l'épave : compartiment moteur, trappe ou couronne de tourelle, habitacle
    const tp = this.tur >= 0 ? new V3().setFromMatrixPosition(P[this.tur].world) : null,
      ex = this.asm.pts.exhaust0;
    this.eng = ENGINE[type]
      ? new V3(...ENGINE[type])
      : ex && ex.part === 0
        ? new V3(ex.pos.x * 0.55, Math.min(hb.y1, Math.max(ex.pos.y, hb.y1 * 0.75)), ex.pos.z * 0.8)
        : new V3(0, hb.y1 * 0.85, hb.z0 * 0.6);
    this.fires = [this.eng, tp || new V3(0, hb.y1 * 0.9, hb.z1 * 0.2), new V3(0, hb.y1 * 0.7, hb.z1 * 0.55)];
    this.hatch = tp || new V3(0, hb.y1 * 0.9, 0);
  }
  begin() {
    this.n = 0;
  }
  /** calcule la matrice de chaque pièce ; d : pose (voir draw) */
  pose(root, d) {
    const A = this.asm.parts;
    if (d.pitch || d.roll || d.heave) {
      const p = d.pitch,
        r = d.roll;
      this.up.multiplyMatrices(root, Q.set(1, -r, 0, 0.6 * r, r, 1, -p, d.heave, 0, p, 1, -0.6 * p, 0, 0, 0, 1));
    } else this.up.copy(root);
    for (let k = 0; k < A.length; k++) {
      const p = A[k],
        w = this.wm[k],
        o = d.over && d.over[k];
      if (o) {
        w.copy(o);
        continue;
      }
      // la caisse reçoit la suspension dans le shader (les roues restent au sol), les autres pièces ici
      if (p.hull) w.multiplyMatrices(root, p.rest);
      else if (p.parent === 0) w.multiplyMatrices(this.up, A[0].rest).multiply(p.rest);
      else w.multiplyMatrices(this.wm[p.parent], p.rest);
      switch (p.kind) {
        case T_SPIN:
          w.multiply(Q.makeRotationY((k % 2 ? 1 : -1) * d.spin));
          break;
        case T_TAIL:
          w.multiply(Q.makeRotationX(d.spin * 1.27));
          break;
        case T_PROP:
          w.multiply(Q.makeRotationZ(d.spin * 1.33));
          break;
        case T_TUR:
          if (d.lift) w.multiply(Q.makeRotationX(-d.lift));
          else w.multiply(Q.makeRotationY(p.num === 1 ? d.ty0 : p.num === 2 ? d.ty1 : d.ty2));
          break;
        case T_DISH:
          w.multiply(Q.makeRotationY(d.dish));
          break;
        case T_REC:
          if (d.droop > 0.002) w.multiply(Q.makeRotationX(d.droop));
          else w.multiply(Q.makeTranslation(0, 0, -(p.num === 2 ? d.rec2 : d.rec)));
          break;
      }
    }
  }
  /**
   * Dessine un véhicule. d : { ty0..2 tourelles, spin angle des rotors, rpm 0 à 1, dish, rec, rec2 (reculs, m), lift, dist (m parcourus), steer, pitch, roll,
   * heave, soot, heat, seed, lost, crumple, crew (part de l'équipage partie), side (chenille cassée : -1, 1), melt, hole [x,y,z,r],
   * r, g, b, dead (épave) ou off (panne) : voyants éteints, droop : tube abaissé (rad), over { pièce : matrice }, hide (bits) }
   */
  draw(root, d) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pose(root, d);
    const j = i * PAS,
      A = this.lot.array,
      h = d.hole;
    A[j] = d.dist;
    A[j + 1] = d.steer;
    A[j + 2] = d.pitch;
    A[j + 3] = d.roll;
    A[j + 4] = d.heave;
    A[j + 5] = d.soot;
    A[j + 6] = d.heat;
    A[j + 7] = d.seed;
    A[j + 8] = d.lost;
    A[j + 9] = d.crumple;
    A[j + 10] = d.rpm || (d.droop > 0.002 ? -d.droop : d.rec); // recul ou abaissement du tube, ou régime du rotor
    A[j + 11] = d.crew;
    A[j + 12] = d.side;
    A[j + 13] = d.melt;
    A[j + 14] = h[0];
    A[j + 15] = h[1];
    A[j + 16] = h[2];
    A[j + 17] = h[3];
    A[j + 18] = d.r;
    A[j + 19] = d.g;
    A[j + 20] = d.b;
    for (const o of this.ims) o.im.setMatrixAt(i, ((d.dead || d.off) && !o.std) || (d.hide >> o.p) & 1 ? ZERO : this.wm[o.p]);
    if (d.rpm > 0.25 && d.r >= 0)
      this.asm.parts.forEach((p, k) => {
        if (p.disc && !((d.hide >> k) & 1) && !(d.over && d.over[k])) this.discs.add(this.wm[k], p.disc, p.kind, d.rpm, this.type);
      });
  }
  end(far) {
    const n = this.n;
    if (far !== this.far) {
      this.far = far;
      for (const g of this.geos) g.setDrawRange(...(far ? g.userData.far : g.userData.near));
    }
    for (const o of this.ims) {
      o.im.count = n;
      o.im.visible = n > 0;
      if (n) {
        o.im.instanceMatrix.clearUpdateRanges();
        o.im.instanceMatrix.addUpdateRange(0, n * 16);
        o.im.instanceMatrix.needsUpdate = true;
      }
    }
    if (n) {
      this.lot.clearUpdateRanges();
      this.lot.addUpdateRange(0, n * PAS);
      this.lot.needsUpdate = true;
    }
  }
  /** position dans le monde d'un point nommé, d'après la dernière pose calculée */
  point(name, out) {
    const p = this.asm.pts[name];
    return p ? out.copy(p.pos).applyMatrix4(this.wm[p.part]) : null;
  }
  dispose() {
    this.ims.forEach(o => o.im.dispose());
    this.geos.forEach(g => g.dispose());
  }
}

// ================================================================== disques de rotor, traces au sol, débris
const attr = (g, n, k, s) => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(k * s), s);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(n, a);
  return a;
};
/** flou de rotation des pales : disques translucides, un seul appel de rendu */
class Discs {
  constructor(max) {
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.iD = attr(g, 'iD', max, 2);
    this.im = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: { t: { value: 0 } },
        vertexShader: `attribute vec2 iD; varying vec2 u, d; void main(){ u = position.xz; d = iD; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position, 1. ); }`,
        fragmentShader: `varying vec2 u, d; uniform float t; void main(){ float r = length( u ); if ( r > 1. ) discard; float a = atan( u.y, u.x );
          // chaque pale : bord d'attaque net puis filé qui s'éteint, largeur constante du moyeu au bout
          float x = fract( ( a * d.y + t * 23. * ( 1. + 2. / d.y ) ) / 6.28318 ) * 6.28318 / d.y * r, b = smoothstep( 0., .02, x ) * ( 1. - smoothstep( .07, .1, x ) ), f = exp( -x * 3.2 );
          float k = pow( max( 0., .5 + .5 * cos( a - t * 5. ) ), 10. ), e = ( 1. - smoothstep( .97, 1., r ) ) * smoothstep( .04, .12, r );
          vec3 c = mix( vec3( .03, .033, .037 ), vec3( .6, .63, .66 ), k * .16 * ( 1. - b ) ); c = mix( c, vec3( .32, .035, .02 ), b * smoothstep( .9, .93, r ) * step( 4., d.y ) );
          gl_FragColor = vec4( c, min( 1., d.x * e * ( .13 + .24 * f + .5 * b ) ) ); }`
      }),
      max
    );
    this.im.frustumCulled = false;
    this.im.renderOrder = 4;
    this.im.count = 0;
    this.max = max;
    this.n = 0;
  }
  add(m, disc, kind, rpm, type) {
    if (this.n >= this.max) return;
    const i = this.n++;
    M.copy(m);
    if (kind === T_TAIL) M.multiply(Q.makeRotationZ(Math.PI / 2));
    else if (kind === T_PROP) M.multiply(Q.makeRotationX(Math.PI / 2));
    M.multiply(Q.makeScale(disc.r, 1, disc.r).setPosition(0, disc.y, 0));
    this.im.setMatrixAt(i, M);
    this.iD.array[i * 2] = (type === 'drone' ? 1.25 : 1) * clamp((rpm - 0.25) * 1.4, 0, 1);
    this.iD.array[i * 2 + 1] = kind === T_SPIN ? (type === 'drone' ? 2 : 5) : 3;
  }
  end(t) {
    this.im.count = this.n;
    this.im.visible = this.n > 0;
    this.im.material.uniforms.t.value = t;
    if (this.n) this.im.instanceMatrix.needsUpdate = this.iD.needsUpdate = true;
    this.n = 0;
  }
  dispose() {
    this.im.geometry.dispose();
    this.im.material.dispose();
    this.im.dispose();
  }
}

/**
 * Traces fraîches de chenilles et de pneus : ruban de segments en anneau, un seul appel, effacement dans le shader. Elles s'estompent peu à peu dans
 * les ornières durables (Ruts). r0, r1 : sang étalé par la voie de gauche et celle de droite.
 */
class Trails {
  constructor(max, h) {
    this.max = max;
    this.h = h;
    this.i = 0;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = attr(g, 'iA', max, 4); // début x y z, demi-largeur
    this.b = attr(g, 'iB', max, 4); // fin x y z, part intérieure vide + genre
    this.c = attr(g, 'iC', max, 4); // directions
    this.d = attr(g, 'iD', max, 4); // naissance, force, abscisses
    this.e = attr(g, 'iE', max, 2); // sang
    this.all = [this.a, this.b, this.c, this.d, this.e];
    g.instanceCount = 0;
    this.born = new Float32Array(max).fill(-1e3);
    this.m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      uniforms: {
        t: { value: 0 },
        life: { value: 60 },
        col: { value: new V3(0.05, 0.04, 0.03) },
        red: { value: new V3(0.13, 0.008, 0.005) },
        blood: { value: 1 }
      },
      vertexShader: `attribute vec4 iA, iB, iC, iD; attribute vec2 iE; uniform float t, life, blood; varying vec4 v; varying vec3 a;
        void main(){ float f = position.y; vec3 p = mix( iA.xyz, iB.xyz, f ); vec2 d = normalize( mix( iC.xy, iC.zw, f ) ); p.xz += vec2( -d.y, d.x ) * position.x * iA.w; p.y += .022;
          v = vec4( position.x, mix( iD.z, iD.w, f ), fract( iB.w ), floor( iB.w ) ); float g = ( t - iD.x ) / life; a = vec3( iD.y * clamp( ( 1. - g ) * 1.7, 0., 1. ) * step( 0., g ), iE * blood );
          gl_Position = a.x > .003 ? projectionMatrix * viewMatrix * vec4( p, 1. ) : vec4( 2., 2., 2., 1. ); }`,
      fragmentShader: `varying vec4 v; varying vec3 a; uniform vec3 col, red; void main(){ float x = abs( v.x ), i = v.z, w = 1. - i, u = ( x - i ) / w; if ( u < 0. ) discard;
          float e = smoothstep( 0., .16, u ) * ( 1. - smoothstep( .84, 1., u ) ), s = v.y, k, b = v.x < 0. ? a.y : a.z;
          if ( v.w < .5 ) { float q = fract( s ); k = .7 + .3 * smoothstep( .1, .25, q ) * ( 1. - smoothstep( .55, .7, q ) ); k *= .84 + .16 * step( .12, abs( u - .5 ) ); }
          else { float q = fract( s * 1.6 + abs( u - .5 ) * 1.4 ); k = .55 + .45 * smoothstep( .1, .25, q ) * ( 1. - smoothstep( .6, .75, q ) ); }
          gl_FragColor = vec4( mix( col, red, min( 1., b * 1.4 ) ), max( a.x, b * .95 * step( .003, a.x ) ) * e * mix( k, .35 + .65 * k, b ) ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  /** ajoute un segment entre la dernière estampille de l'objet o et la position donnée */
  add(o, x, z, dx, dz, hw, inner, kind, pitch, alpha, t, r0 = 0, r1 = 0) {
    const l = Math.hypot(x - o.tx, z - o.tz);
    if (o.tx !== undefined && l < 1.2) {
      const i = this.i++ % this.max,
        j = i * 4,
        A = this.a.array,
        B = this.b.array,
        K = this.c.array,
        N = this.d.array,
        s0 = o.ts || 0,
        s1 = s0 + l / pitch;
      A[j] = o.tx;
      A[j + 1] = this.h(o.tx, o.tz);
      A[j + 2] = o.tz;
      A[j + 3] = hw;
      B[j] = x;
      B[j + 1] = this.h(x, z);
      B[j + 2] = z;
      B[j + 3] = inner + kind;
      K[j] = o.tdx;
      K[j + 1] = o.tdz;
      K[j + 2] = dx;
      K[j + 3] = dz;
      N[j] = t;
      N[j + 1] = alpha;
      N[j + 2] = s0;
      N[j + 3] = s1;
      this.e.array[i * 2] = r0;
      this.e.array[i * 2 + 1] = r1;
      o.ts = s1 % 64;
      this.born[i] = t;
      this.g.instanceCount = Math.min(this.i, this.max);
      for (const a of this.all) {
        a.addUpdateRange(i * a.itemSize, a.itemSize);
        a.needsUpdate = true;
      }
    }
    o.tx = x;
    o.tz = z;
    o.tdx = dx;
    o.tdz = dz;
  }
  update(t, dt) {
    const u = this.m.uniforms;
    u.t.value = t;
    // l'anneau est plein : les plus vieux segments s'effacent avant d'être remplacés
    const age = this.i > this.max ? t - this.born[this.i % this.max] : 1e3;
    u.life.value += (clamp(age, 8, 60) - u.life.value) * Math.min(1, dt * 1.5);
    this.mesh.visible = this.i > 0;
  }
  clear() {
    this.i = 0;
    this.g.instanceCount = 0;
    this.born.fill(-1e3);
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
  }
}

/**
 * Ornières : ruban posé sur chaque route, qui garde toute la partie la trace de ce qui est passé (chenilles, pneus, sang).
 * Chaque section de 0,16 case ne retient que quatre nombres ; un seul appel de rendu pour toute la carte.
 */
const RUT = 0.16;
class Ruts {
  constructor(map, h) {
    const P = map.paths,
      N = P.map(p => Math.ceil(p.length / RUT) + 1),
      n = N.reduce((a, b) => a + b, 0),
      pos = new Float32Array(n * 6),
      uv = new Float32Array(n * 4),
      ix = [],
      o = {};
    this.off = [];
    this.n = n;
    // usure : chenilles, pneus, sang à gauche, sang à droite (deux sommets par section)
    this.w = new Float32Array(n * 4);
    this.a = new Float32Array(n * 8);
    this.no = new Uint8Array(n); // pont, barge, eau : rien ne s'imprime
    this.dirty = false;
    this.t = 0;
    let k = 0;
    P.forEach((p, q) => {
      this.off.push(k);
      for (let i = 0; i < N[q]; i++, k++) {
        const s = Math.min(p.length, i * RUT);
        p.at(s, 0, o);
        this.no[k] = map.deck(o.x, o.z) !== null || (map.water.length && waterDist(map, o.x, o.z) < 0) ? 1 : 0;
        for (const d of [0, 1]) {
          const l = d ? 0.62 : -0.62,
            x = o.x - o.dz * l,
            z = o.z + o.dx * l;
          pos.set([x, h(x, z) + 0.017, z], k * 6 + d * 3);
          uv.set([l, s], k * 4 + d * 2);
        }
        if (i) ix.push(k * 2 - 2, k * 2, k * 2 - 1, k * 2 - 1, k * 2, k * 2 + 1);
      }
    });
    const g = (this.g = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.at = new THREE.BufferAttribute(this.a, 4);
    this.at.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aU', this.at);
    g.setIndex(ix);
    this.m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: { col: { value: new V3(0.05, 0.04, 0.03) }, red: { value: new V3(0.1, 0.008, 0.005) }, blood: { value: 1 } },
      vertexShader: `attribute vec4 aU; varying vec4 u; varying vec2 q; void main(){ u = aU; q = uv; gl_Position = projectionMatrix * viewMatrix * vec4( position, 1. ); }`,
      fragmentShader: `varying vec4 u; varying vec2 q; uniform vec3 col, red; uniform float blood;
        float h( vec2 p ){ p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
        float n( vec2 x ){ vec2 i = floor( x ), f = fract( x ); f = f * f * ( 3. - 2. * f ); return mix( mix( h( i ), h( i + vec2( 1., 0. ) ), f.x ), mix( h( i + vec2( 0., 1. ) ), h( i + vec2( 1., 1. ) ), f.x ), f.y ); }
        float band( float x, float c, float w ){ x = abs( x - c ) / w; return 1. - smoothstep( .55, 1., x ); }
        void main(){ float a = n( vec2( q.y * 1.7, 3. ) ) * .05 - .025 + q.x, x = abs( a ), g = n( q * vec2( 9., 5. ) ) * .6 + n( q * vec2( 31., 23. ) ) * .4;
          // plus il en passe, plus la voie s'élargit et se brouille
          float t = band( x, .375, .075 + .06 * u.x ) * u.x * ( .62 + .38 * mix( step( .42, fract( q.y * 17. ) ), .8, u.x ) ),
            w = max( band( x, .215, .035 + .02 * u.y ), band( x, .29, .05 + .025 * u.y ) ) * u.y,
            k = max( t, w * .8 ) * ( .45 + .75 * g ), b = blood * ( q.x < 0. ? u.z : u.w ) * band( x, .375, .1 ) * smoothstep( .25, .7, g + .15 );
          k = max( k * .74, b * .8 ); if ( k < .01 ) discard; gl_FragColor = vec4( mix( col, red, clamp( b * 1.6, 0., 1. ) ), k ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
  }
  /** un engin est passé de l'abscisse s0 à s1 ; kind 0 : chenilles, 1 : pneus ; k : poids ; r0, r1 : sang */
  add(path, s0, s1, kind, k, r0, r1) {
    const o = this.off[path],
      e = (this.off[path + 1] ?? this.n) - 1;
    for (let i = Math.max(o, o + Math.ceil(s0 / RUT)); i <= Math.min(e, o + Math.floor(s1 / RUT)); i++) {
      if (this.no[i]) continue;
      const j = i * 4 + kind;
      this.w[j] += (1 - this.w[j]) * k;
      if (r0) this.w[i * 4 + 2] = Math.max(this.w[i * 4 + 2], r0);
      if (r1) this.w[i * 4 + 3] = Math.max(this.w[i * 4 + 3], r1);
      this.a.set(this.w.subarray(i * 4, i * 4 + 4), i * 8);
      this.a.set(this.w.subarray(i * 4, i * 4 + 4), i * 8 + 4);
      this.dirty = true;
    }
  }
  /** les envois à la carte graphique sont groupés */
  update(dt) {
    this.t += dt;
    if (!this.dirty || this.t < 0.3) return;
    this.t = 0;
    this.dirty = false;
    this.at.needsUpdate = true;
    this.mesh.visible = true;
  }
  /** réglage « gore » coupé */
  clean() {
    for (let i = 0; i < this.n; i++) {
      this.w[i * 4 + 2] = this.w[i * 4 + 3] = 0;
      this.a[i * 8 + 2] = this.a[i * 8 + 3] = this.a[i * 8 + 6] = this.a[i * 8 + 7] = 0;
    }
    this.at.needsUpdate = true; // tout de suite : le réglage se change souvent en pause
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
  }
}

/** phares, la nuit : faisceaux couchés sur la route et halos des optiques, un seul appel additif */
class Lamps {
  constructor(max) {
    this.max = max;
    this.n = 0;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    // trois plans : le faisceau au sol, puis les deux optiques
    const p = [],
      k = [],
      ix = [];
    for (let i = 0; i < 3; i++) {
      p.push(-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0);
      k.push(i, i, i, i);
      ix.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(p), 3));
    g.setAttribute('aK', new THREE.BufferAttribute(new Float32Array(k), 1));
    g.setIndex(ix);
    this.a = attr(g, 'iA', max, 4); // nez au sol x y z, cap
    this.b = attr(g, 'iB', max, 4); // écart et hauteur des phares, intensité, tangage de la route
    g.instanceCount = 0;
    this.m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
      vertexShader: `attribute float aK; attribute vec4 iA, iB; varying vec3 v; varying float w; void main(){ vec2 d = vec2( sin( iA.w ), cos( iA.w ) ), r = vec2( d.y, -d.x ); v = vec3( position.xy, aK ); w = iB.z;
        if ( aK < .5 ) { vec3 p = iA.xyz; float l = position.y * 2.9 - .12; p.xz += d * l + r * position.x * ( .34 + l * .36 ); p.y += .035 - iB.w * l; gl_Position = projectionMatrix * viewMatrix * vec4( p, 1. ); }
        else { vec3 p = iA.xyz; p.xz += r * iB.x * ( aK < 1.5 ? -1. : 1. ) + d * .02; p.y += iB.y; vec4 m = viewMatrix * vec4( p, 1. ); m.xy += ( position.xy * vec2( 1., 2. ) - vec2( 0., 1. ) ) * .13; m.z += .06; gl_Position = projectionMatrix * m; } }`,
      fragmentShader: `varying vec3 v; varying float w; void main(){ float a; if ( v.z < .5 ) { float y = v.y, x = v.x * ( .3 + y * 1.044 ); float p = ( x - .16 - y * .1 ) / ( .07 + y * .26 ), q = ( x + .16 + y * .1 ) / ( .07 + y * .26 ), c = max( exp( -p * p ), exp( -q * q ) );
          a = c * smoothstep( 0., .06, y ) * pow( max( 0., 1. - y ), 1.6 ) * .62; } else { float r = length( vec2( v.x, v.y * 2. - 1. ) ); a = exp( -r * r * 9. ) * 1.7 + exp( -r * 3.4 ) * .35; a *= 1. - smoothstep( .7, 1., r ); }
          if ( a < .004 ) discard; gl_FragColor = vec4( vec3( 1., .8, .5 ) * a * w, 1. ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  add(x, y, z, yaw, dx, h, k, slope) {
    if (this.n >= this.max) return;
    const j = this.n++ * 4,
      A = this.a.array,
      B = this.b.array;
    A[j] = x;
    A[j + 1] = y;
    A[j + 2] = z;
    A[j + 3] = yaw;
    B[j] = dx;
    B[j + 1] = h;
    B[j + 2] = k;
    B[j + 3] = slope;
  }
  end() {
    this.g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) this.a.needsUpdate = this.b.needsUpdate = true;
    this.n = 0;
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
  }
}
/** pièces projetées : plusieurs formes dans une seule géométrie, le shader ne garde que celle demandée */
const D_WHEEL = 0,
  D_PLATE = 1,
  D_PANEL = 2,
  D_BEAM = 3,
  D_CHUNK = 4,
  D_LINKS = 5,
  D_BLADE = 6;
class Shards {
  constructor(max, h) {
    this.max = max;
    this.h = h;
    this.L = [];
    // tri : une teinte par facette et normales d'origine (roue), sinon dégradé par sommet et facettes
    const paint = (g, f, id, tri) => {
      const p = g.attributes.position,
        c = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const a = tri ? i - (i % 3) : i,
          m = (q, k) => (tri ? (p[q](a) + p[q](a + 1) + p[q](a + 2)) / 3 : p[q](k));
        c.set(f(m('getX', i), m('getY', i), m('getZ', i)), i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.setAttribute('aV', new THREE.BufferAttribute(new Float32Array(p.count).fill(id), 1));
      g.deleteAttribute('uv');
      if (!tri) g.computeVertexNormals();
      return g;
    };
    const warp = (g, f) => {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, ...f(p.getX(i), p.getY(i), p.getZ(i)));
      return g.index ? g.toNonIndexed() : g;
    };
    const tyre = new THREE.LatheGeometry(
      [
        [0.02, -0.12],
        [0.52, -0.2],
        [0.98, -0.29],
        [0.98, 0.29],
        [0.52, 0.2],
        [0.02, 0.12]
      ].map(p => new THREE.Vector2(...p)),
      9
    );
    /** tôle déchirée : contour irrégulier, pliée, deux faces et une tranche ; f : (x, z) -> hauteur */
    const sheet = (P, th, f, col, id) => {
      const n = P.length,
        v = [],
        c = [],
        up = P.map(p => [p[0], f(p[0], p[1]) + th, p[1]]),
        dn = P.map(p => [p[0], f(p[0], p[1]), p[1]]),
        put = (a, b, d, k) => {
          for (const q of [a, b, d]) {
            v.push(...q);
            c.push(...col(q[0], q[2], k));
          }
        },
        mid = [0.1, f(0.1, 0) + th, 0],
        low = [0.1, f(0.1, 0), 0];
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        put(mid, up[j], up[i], 0);
        put(low, dn[i], dn[j], 1);
        put(up[i], up[j], dn[j], 2);
        put(up[i], dn[j], dn[i], 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(c), 3));
      g.setAttribute('aV', new THREE.BufferAttribute(new Float32Array(v.length / 3).fill(id), 1));
      g.computeVertexNormals();
      return g;
    };
    /** peinture au milieu, bord brûlé et cassure de métal, revers noir */
    const burnt = e => (x, z, k) => {
      const q = Math.hypot(x / e[0], z / e[1]);
      return k === 2 ? [0.34, 0.32, 0.3] : k ? [0.09, 0.085, 0.08] : q > 0.72 ? [0.1, 0.085, 0.075] : [0.95, 0.95, 0.95];
    };
    const G = [
      paint(tyre.toNonIndexed(), (x, y, z) => (Math.hypot(x, z) < 0.5 ? [0.11, 0.1, 0.095] : [0.02, 0.019, 0.018]), D_WHEEL, true),
      sheet(
        [
          [-1, -0.42],
          [-0.3, -0.62],
          [0.55, -0.72],
          [0.98, -0.2],
          [0.66, 0.16],
          [0.86, 0.6],
          [-0.35, 0.74],
          [-0.72, 0.3]
        ],
        0.05,
        (x, z) => 0.26 * x * x + 0.16 * Math.sin(z * 3 + x * 2),
        burnt([1, 0.75]),
        D_PLATE
      ),
      // porte, trappe, capot : presque entier, gauchi
      sheet(
        [
          [-0.72, -0.86],
          [0.5, -0.95],
          [0.74, -0.7],
          [0.7, 0.55],
          [0.44, 0.93],
          [-0.3, 0.82],
          [-0.74, 0.9]
        ],
        0.07,
        (x, z) => 0.12 * z * z + 0.1 * x * z,
        burnt([0.85, 1.05]),
        D_PANEL
      ),
      paint(
        warp(new THREE.CylinderGeometry(0.08, 0.08, 2, 4, 3, true).rotateZ(Math.PI / 2), (x, y, z) => [
          x,
          y + 0.22 * x * x,
          z + 0.12 * Math.sin(x * 3)
        ]),
        () => [0.16, 0.15, 0.14],
        D_BEAM
      ),
      paint(
        mergeGeometries(
          [
            new THREE.BoxGeometry(0.85, 0.42, 0.52),
            new THREE.CylinderGeometry(0.2, 0.24, 0.95, 5, 1, true).rotateZ(1.2).translate(0.15, 0.2, 0.12)
          ].map(o => o.toNonIndexed())
        ),
        (x, y) => (y > 0.16 ? [0.2, 0.185, 0.17] : [0.075, 0.07, 0.066]),
        D_CHUNK
      ),
      paint(
        warp(new THREE.BoxGeometry(2.2, 0.16, 0.95, 3, 1, 1), (x, y, z) => [x, y + 0.12 * Math.sin(x * 1.7), z]),
        (x, y, z) => (Math.abs(z) > 0.3 || y < 0 ? [0.13, 0.12, 0.11] : [0.3, 0.28, 0.26]),
        D_LINKS
      ),
      paint(
        // pale cassée : vrillée, pliée, le pied arraché en biais et le bout effilé, noircie par le feu
        warp(new THREE.BoxGeometry(2, 0.03, 0.12, 6, 1, 1), (x, y, z) => {
          const e = x > 0.9 ? 0.45 : 1,
            a = 0.35 * x;
          return [
            x < -0.9 ? x + z * 2.6 : x > 0.9 ? x - z * 0.9 : x,
            y + 0.13 * x * x * x + (x > 0.3 ? (x - 0.3) * 0.22 : 0) + z * e * Math.sin(a),
            z * e * Math.cos(a) + 0.05 * Math.sin(x * 2.3)
          ];
        }),
        x => (x < -0.8 ? [0.2, 0.185, 0.165] : x > 0.75 ? [0.1, 0.088, 0.062] : [0.04, 0.041, 0.043]),
        D_BLADE
      )
    ];
    const g = (this.g = mergeGeometries(G));
    G.forEach(o => o.dispose());
    this.iV = attr(g, 'iV', max, 1);
    const pick = sh => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aV, iV;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nif ( abs( aV - iV ) > .5 ) transformed = vec3( 0. );');
    };
    const m = (this.m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.12, side: THREE.DoubleSide }));
    m.onBeforeCompile = sh => {
      sh.uniforms.uFill = fill;
      pick(sh);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uFill;')
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse += diffuseColor.rgb * uFill * 1.6;');
    };
    m.customProgramCacheKey = () => 'vhshard';
    this.dm = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    this.dm.onBeforeCompile = pick;
    this.dm.customProgramCacheKey = () => 'vhshardd';
    const im = (this.im = new THREE.InstancedMesh(g, m, max));
    im.customDepthMaterial = this.dm;
    im.castShadow = im.receiveShadow = true;
    im.frustumCulled = false;
    im.count = 0;
    im.setColorAt(0, C.set(1, 1, 1));
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.instanceColor.setUsage(THREE.DynamicDrawUsage);
  }
  /** v : vitesse {x,y,z} ; s : échelle (cases, demi-longueur) ; c : couleur [r,g,b] ; fire : traînée de feu */
  add(kind, x, y, z, vx, vy, vz, s, c, fire = 0, life = 9) {
    if (this.L.length >= this.max) this.L.shift();
    const o = {
      kind,
      p: new V3(x, y, z),
      vx,
      vy,
      vz,
      s,
      c,
      fire,
      t: 0,
      life: life * R(0.8, 1.2),
      q: new THREE.Quaternion().setFromEuler(e3.set(R(0, 6), R(0, 6), R(0, 6))),
      ax: new V3(R(-1, 1), R(-0.4, 0.4), R(-1, 1)).normalize(),
      w: R(6, 16)
    };
    this.L.push(o);
    return o;
  }
  step(dt, V) {
    const L = this.L,
      im = this.im;
    let n = 0;
    for (const o of L) {
      o.t += dt;
      if (o.t > o.life) continue;
      let g = this.h(o.p.x, o.p.z, o.p.y);
      if (o.gy !== undefined && g - o.gy > 0.2 && g - o.p.y > 0.12) {
        // paroi d'un plateau : la pièce rebondit au lieu de remonter dessus
        o.p.x = o.bx;
        o.p.z = o.bz;
        o.vx *= -0.35;
        o.vz *= -0.35;
        g = o.gy;
      }
      o.gy = g;
      o.bx = o.p.x;
      o.bz = o.p.z;
      const th = o.kind === D_WHEEL ? o.s * 0.28 : o.kind === D_CHUNK ? o.s * 0.45 : o.s * 0.12;
      // dans l'eau elle s'enfonce, qu'elle y tombe droit ou après un rebond sur un pont
      if (!o.sunk && o.p.y < SURF + 0.02 && V.soaks(o.p.x, o.p.z)) {
        o.sunk = true;
        o.fire = 0;
        o.life = Math.min(o.life, o.t + 1.6);
        V.splash(o.p.x, o.p.z, o.s);
      }
      if (o.sunk) {
        const f = Math.exp(-dt * 5);
        o.vx *= f;
        o.vz *= f;
        o.vy = -0.4;
        o.p.x += o.vx * dt;
        o.p.y += o.vy * dt;
        o.p.z += o.vz * dt;
        q4.setFromAxisAngle(o.ax, dt * 0.9);
        o.q.premultiply(q4);
      } else if (!o.rest) {
        o.vy -= G * dt;
        o.p.x += o.vx * dt;
        o.p.y += o.vy * dt;
        o.p.z += o.vz * dt;
        q4.setFromAxisAngle(o.ax, o.w * dt);
        o.q.premultiply(q4);
        if (o.p.y < g + th && o.vy < 0 && !(g < SURF && V.soaks(o.p.x, o.p.z))) {
          o.p.y = g + th;
          if (o.vy < -1.3) V.fx.k > 0.6 && V.puffs(o.p.x, g + 0.03, o.p.z, o.s, 1);
          const k = o.kind === D_WHEEL ? 0.5 : 0.34;
          o.vy *= -k;
          o.vx *= 0.62;
          o.vz *= 0.62;
          o.w *= 0.55;
          if (Math.abs(o.vy) < 0.45 && Math.hypot(o.vx, o.vz) < 0.35) o.rest = o.t;
        }
      } else if (o.t - o.rest < 0.35) {
        // se couche à plat
        a3.set(0, 1, 0).applyQuaternion(o.q);
        b3.set(0, a3.y < 0 ? -1 : 1, 0);
        q4.setFromUnitVectors(a3, b3);
        r4.identity().slerp(q4, Math.min(1, dt * 14));
        o.q.premultiply(r4);
      }
      if (o.fire > 0) {
        o.fire -= dt;
        if (Math.random() < dt * 26 * V.fx.k) V.flame(o.p.x, o.p.y, o.p.z, 0.1 + o.s * 0.5, 0.35, 0, 0.35, 0);
        if (Math.random() < dt * 16 * V.fx.k) V.smoke(o.p.x, o.p.y, o.p.z, 0, 0.18, 0, 0.05, 0.22, 1.1, 0.1, 0.5);
      }
      const sink = Math.max(0, o.t - o.life + 1) * o.s * 0.6;
      M.compose(v3.copy(o.p).setY(o.p.y - sink), o.q, sc.setScalar(o.s));
      im.setMatrixAt(n, M);
      im.instanceColor.array.set(o.c, n * 3);
      this.iV.array[n] = o.kind;
      L[n++] = o;
    }
    L.length = n;
    im.count = n;
    im.visible = n > 0;
    if (n) im.instanceMatrix.needsUpdate = im.instanceColor.needsUpdate = this.iV.needsUpdate = true;
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
    this.dm.dispose();
    this.im.dispose();
  }
}

/** corps rigide simplifié (inertie isotrope) : contacts par points contre le sol, rebonds, frottement, mise au repos */
class Rigid {
  /** m : matrice monde de la pièce (échelle uniforme k) ; com : centre de masse local (m) ; pts : points de contact locaux */
  constructor(m, k, com, pts) {
    this.k = k;
    this.com = com;
    m.decompose((this.p = new V3()), (this.q = new THREE.Quaternion()), v3);
    this.p.copy(com).applyMatrix4(m);
    this.v = new V3();
    this.w = new V3();
    this.pts = pts.map(p => p.clone().sub(com).multiplyScalar(k));
    let i = 0;
    for (const p of this.pts) i = Math.max(i, p.lengthSq());
    this.I = i * 0.36;
    this.m = new M4();
    this.still = 0;
    this.hits = 0;
    this.write();
  }
  write() {
    this.m.compose(this.p, this.q, sc.setScalar(this.k));
    this.m.multiply(Q.makeTranslation(-this.com.x, -this.com.y, -this.com.z));
  }
  step(dt, h) {
    if (this.rest) return;
    let gy = h(this.p.x, this.p.z, this.p.y);
    if (this.gy !== undefined && gy - this.gy > 0.2 && gy - this.p.y > 0.1) {
      // paroi d'un plateau : rebond
      this.p.x = this.bx;
      this.p.z = this.bz;
      if (Math.hypot(this.v.x, this.v.z) > 1) this.hits = Math.max(this.hits, 1.3);
      this.v.x *= -0.35;
      this.v.z *= -0.35;
      gy = this.gy;
    }
    this.gy = gy;
    this.bx = this.p.x;
    this.bz = this.p.z;
    const n = Math.max(1, Math.ceil(dt / 0.011)),
      d = dt / n,
      { p, v, w, I } = this;
    for (let s = 0; s < n; s++) {
      v.y -= G * d;
      p.addScaledVector(v, d);
      const a = w.length();
      if (a > 1e-4) this.q.premultiply(q4.setFromAxisAngle(a3.copy(w).divideScalar(a), a * d)).normalize();
      let low = 0,
        m = 0;
      if (p.y - gy < 1.6)
        for (const o of this.pts) {
          const r = b3.copy(o).applyQuaternion(this.q),
            y = p.y + r.y - gy;
          if (y >= 0) continue;
          m++;
          low = Math.min(low, y);
          c3.crossVectors(w, r).add(v);
          if (c3.y < 0) {
            const e = c3.y < -0.9 ? 0.3 : 0,
              j = (-(1 + e) * c3.y) / (1 + (r.x * r.x + r.z * r.z) / I);
            if (c3.y < -1.1) this.hits = Math.max(this.hits, -c3.y);
            v.y += j;
            w.x -= (r.z * j) / I;
            w.z += (r.x * j) / I;
            const t = Math.hypot(c3.x, c3.z);
            if (t > 1e-4) {
              const f = -Math.min(0.62 * j, t / (1 + r.lengthSq() / I)) / t;
              a3.set(c3.x * f, 0, c3.z * f);
              v.add(a3);
              w.add(b3.cross(a3).divideScalar(I));
            }
          }
        }
      p.y -= low;
      if (m) {
        w.multiplyScalar(Math.exp(-3.2 * d));
        v.multiplyScalar(Math.exp(-1.2 * d));
        this.still = v.lengthSq() + w.lengthSq() * I < 0.03 ? this.still + d : 0;
      }
    }
    if (this.still > 0.3) this.rest = true;
    this.write();
  }
}
const MIST = [0.8, 0.88, 0.9],
  FOAM = [1.5, 1.62, 1.66];
const corners = b => {
  const o = [];
  for (const x of [b.x0, b.x1]) for (const y of [b.y0, b.y1]) for (const z of [b.z0, b.z1]) o.push(new V3(x * 0.94, y, z * 0.96));
  return o;
};

// ================================================================== ensemble
/**
 * Tous les véhicules et aéronefs. Utilisé par Units :
 *   add(type, model) crée le lot ; begin() / end() encadrent une image ;
 *   sync(e, o) dessine un ennemi vivant, o = {x,y,z,gy, vis, fr, hpf, r,g,b, world, dt} ;
 *   kill(e, ev) crée l'épave ; step(dt) anime les épaves.
 * Crochets pour la scène :
 *   onCrash(w) : écrasement ou forte détonation (w.x, w.z, w.e), pour le son et la secousse ;
 *   onShot(x, z, nom, volume) : son à jouer (enemy_mg, enemy_cannon, explosion1, explosion2, impact_metal...) ;
 *   solo = true : l'explosion de la mort est dessinée ici, dosée selon l'arme ; la scène ne garde alors que le son, la secousse et l'éclair.
 *   Tant que solo est faux, la scène continue de lancer elle-même F.explosion à chaque destruction.
 *   onBail(x, z, {n, dx, dz, fire}) : n hommes sautent de l'épave ; onCrush(x, z, r, dx, dz) : une chenille, une roue ou une tourelle passe ici,
 *   vrai si elle a écrasé un corps (la voie reste alors rouge sur une à deux cases) ; onBlast(x, z, r, p, k) : souffle d'une chute ou d'une soute
 *   (à défaut, units.blast) ;
 *   onRam(x, z, r, dx, dz) : un char bouscule ce qui dépasse sur la route. Tous facultatifs.
 *   units (posé par Units) : réglage du sang.
 */
export class Vehicles {
  constructor(fx, height) {
    this.fx = fx;
    this.low = height;
    this.h = (x, z, y) => this.ground(x, z, y);
    this.group = new THREE.Group();
    this.sets = {};
    this.wrecks = [];
    this.obs = []; // caisses, moitiés de camion et tourelles tombées sur la route
    this.sky = []; // aéronefs affichés, pour les écarter
    this.live = []; // véhicules terrestres affichés, pour pousser les épaves
    this.q = []; // impacts à venir des tirs ennemis
    this.bits = []; // leurres
    this.t = 0;
    this.shots = 20;
    this.solo = false;
    this.calm = 1; // moins de fumée par engin quand il y en a beaucoup
    this.night = 0;
    this.pale = 0; // sable ou canyon clair : la poussière des engins ne doit pas effacer l'escorte
    const k = fx.k;
    this.discs = new Discs(240); // une vague compte jusqu’à 30 drones par groupe, à quatre rotors chacun
    this.trails = new Trails(Math.round(1500 * k), this.h);
    this.shards = new Shards(Math.round(140 * k), this.h);
    this.lamps = new Lamps(40);
    // fumées et poussières des véhicules : lot séparé, pour ne pas chasser celles des tirs
    this.sm = fx.T && fx.T.smoke ? new Batch(fx.T.smoke, 8, 8, Math.ceil(760 * k), { order: 5, mix: 1, lit: 1 }) : null;
    this.group.add(this.discs.im, this.trails.mesh, this.shards.im, this.lamps.mesh);
    if (this.sm) this.group.add(this.sm.mesh);
    this.D = {
      ty0: 0,
      ty1: 0,
      ty2: 0,
      spin: 0,
      rpm: 0,
      dish: 0,
      rec: 0,
      rec2: 0,
      lift: 0,
      dist: 0,
      steer: 0,
      pitch: 0,
      roll: 0,
      heave: 0,
      soot: 0,
      heat: 0,
      seed: 0,
      lost: 0,
      crumple: 0,
      crew: 0,
      side: 0,
      melt: 0,
      hole: NOHOLE,
      r: 1,
      g: 1,
      b: 1,
      dead: false,
      off: false,
      droop: 0,
      over: null,
      hide: 0
    };
  }
  add(t, model) {
    const E = ENEMIES[t] || {},
      s = new VehicleSet(t, model, E.boss ? 10 : t === 'drone' || /jeep|tank/.test(t) ? 110 : 80, this.discs);
    this.sets[t] = s;
    this.group.add(s.group);
  }
  /**
   * Sol sous un véhicule : le tablier sur les ponts, la route au fond des tunnels.
   * Avec y, pour ce qui tombe du ciel : la butte d'un tunnel arrête ce qui se trouve au-dessus d'elle.
   */
  ground(x, z, y) {
    const g = this.low(x, z);
    if (y === undefined) return g;
    const t = this.fx.h(x, z);
    return t > g && y > t - 0.15 ? t : g;
  }
  /** hauteur du plancher s'il y en a un sous le point (tablier de pont, barge de débarquement et sa rampe), sinon null */
  deck(x, z) {
    const m = this.world && this.world.map;
    if (!m) return null;
    return m.deck(x, z);
  }
  begin() {
    for (const k in this.sets) {
      const s = this.sets[k];
      if (s.cam) this.cam = s.cam;
      s.begin();
    }
    if (this.cam) VIEW.setFromProjectionMatrix(Q.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse));
    this.live.length = 0;
    this.spread();
    this.sky.length = 0;
  }
  /** la simulation étage déjà les aéronefs ; ici, ceux qui se frôleraient quand même s'écartent, ailes et rotors compris */
  spread() {
    const A = this.sky,
      n = A.length;
    for (const e of A) e.vh.oxT = e.vh.oyT = 0;
    for (let i = 1; i < n; i++) {
      const e = A[i],
        V = e.vh,
        p = SPAN[e.type];
      for (let j = 0; j < i; j++) {
        const f = A[j],
          U = f.vh,
          q = SPAN[f.type],
          x = V.bx - U.bx,
          z = V.bz - U.bz,
          y = V.by - U.by,
          la = z * e.dx - x * e.dz,
          al = x * e.dx + z * e.dz,
          need = (p[1] + q[1]) * 1.06 - Math.abs(la);
        if (need <= 0 || Math.abs(al) > (p[0] + q[0]) * 1.1 || Math.abs(y) > 0.42) continue;
        const d = la >= 0 ? 1 : -1,
          same = f.dx * e.dx + f.dz * e.dz >= 0 ? 1 : -1,
          h = y >= 0 ? 0.13 : -0.13;
        V.oxT += d * need * 0.52;
        U.oxT -= d * same * need * 0.52;
        V.oyT += h;
        U.oyT -= h;
      }
    }
  }
  end() {
    const c = this.fx.cam,
      far = !c || c.dist > (this.far ? 14 : 16);
    this.far = far;
    this.shards.im.castShadow = !far; // à cette distance l'ombre d'une tôle fait un ou deux pixels
    for (const k in this.sets) this.sets[k].end(far);
    this.discs.end(this.t);
    this.lamps.end();
    const n = this.live.length;
    this.calm = n > 8 ? Math.max(0.4, 8 / n) : 1;
  }

  // ------------------------------------------------ petites recettes
  /** fumée ou poussière ; c : gris (nombre) ou couleur [r,g,b] ; k = 1 : nappe couchée au sol ; up : remontée à l'écran, pour que le sol ne la coupe pas net */
  smoke(x, y, z, vx, vy, vz, s0, s1, life, c, a, drag = 0.9, up = 0, k = 0) {
    const B = this.sm || this.fx.smoke;
    // le lot se remplit : les émissions s'espacent au lieu de couper les anciennes
    if (B.L.length > B.max * 0.55 && Math.random() < (B.L.length / B.max - 0.55) * 2.4) return;
    const n = typeof c === 'number';
    B.add({
      x,
      y,
      z,
      vx,
      vy,
      vz,
      drag,
      life: life * R(0.8, 1.2),
      s0,
      s1,
      rot: R(0, 6.28),
      vr: R(-0.6, 0.6),
      r: n ? c : c[0],
      g: n ? c * 0.96 : c[1],
      b: n ? c * 0.92 : c[2],
      a,
      up,
      k,
      f0: k ? 22 : 4,
      f1: 62,
      fl: Math.random() < 0.5,
      fin: 0.12,
      fout: 0.65
    });
  }
  /** poussière du thème, un peu réchauffée : la fumée de la planche tire sur le gris */
  dustCol() {
    const c = this.fx.soil || this.fx.dustC || [0.42, 0.36, 0.28],
      o = this.dc || (this.dc = [0, 0, 0]);
    o[0] = c[0] * 1.3;
    o[1] = c[1] * 1.14;
    o[2] = c[2] * 0.95;
    return o;
  }
  puffs(x, y, z, s, n) {
    const c = this.dustCol();
    for (let i = 0; i < n; i++) {
      const a = R(0, 6.28),
        v = R(0.2, 0.9) * (0.4 + s);
      this.smoke(x, y, z, Math.cos(a) * v, R(0.1, 0.35), Math.sin(a) * v, 0.06 + s * 0.2, 0.2 + s * 0.9, 1, c, 0.4, 2.2, 0.35);
    }
  }
  flame(x, y, z, s, life = 0.6, vx = 0, vy = 0.5, vz = 0) {
    const f0 = R(0, 38),
      B = this.fx.fire,
      full = B.L.length / B.max;
    // le lot de flammes est partagé avec les tirs : on lui laisse de la place
    if (full > 0.7 && Math.random() < (full - 0.7) * 3) return;
    B.add({
      x,
      y: y + s * 0.35,
      z,
      vx,
      vy,
      vz,
      drag: 1.2,
      life: life * R(0.8, 1.25),
      s0: s * 0.62,
      s1: s * 1.25,
      rot: R(-0.25, 0.25),
      fl: Math.random() < 0.5,
      f0,
      f1: f0 + 25,
      r: 2.5,
      g: 1.7,
      b: 1.1,
      a: 0.8,
      fin: 0.12,
      fout: 0.5
    });
  }
  sparks(x, y, z, n, v, s = 0.05, c = [6, 2.8, 0.8]) {
    const gy = this.h(x, z) + 0.01;
    for (let i = many(n * this.fx.k); i > 0; i--) {
      const a = R(0, 6.28),
        u = R(0.3, 1) * v;
      this.fx.spark.add({
        x,
        y,
        z,
        vx: Math.cos(a) * u,
        vy: R(0.4, 1.3) * v,
        vz: Math.sin(a) * u,
        grav: 7,
        drag: 0.5,
        life: R(0.35, 0.9),
        s0: s * 0.8,
        s1: 0.012,
        gy,
        r: c[0],
        g: c[1],
        b: c[2],
        fout: 0.5
      });
    }
  }
  /** souffle d'une soute, d'une chute : relance corps et débris de l'infanterie autour */
  gust(x, z, r, p, k) {
    if (this.onBlast) this.onBlast(x, z, r, p, k);
    else if (this.units && this.units.blast) this.units.blast(x, z, r, p, k);
  }
  wet(x, z) {
    const m = this.world && this.world.map;
    return !!m && m.water.length > 0 && waterDist(m, x, z) < -0.05 && !/neige|volcan/.test(m.level.theme) && this.deck(x, z) === null;
  }
  /** eau assez profonde pour avaler une tôle */
  soaks(x, z) {
    return this.wet(x, z) && this.h(x, z) < SURF - 0.02;
  }
  /** petite gerbe et ride là où une pièce tombe à l'eau ; s : demi-taille */
  splash(x, z, s) {
    const n = many((3 + s * 9) * this.fx.k);
    for (let i = 0; i < n; i++)
      this.smoke(
        x + R(-s, s) * 0.5,
        SURF + 0.05,
        z + R(-s, s) * 0.5,
        R(-0.3, 0.3),
        R(0.8, 1.7) * (0.6 + s),
        R(-0.3, 0.3),
        0.04,
        0.12 + s * 0.3,
        0.55,
        FOAM,
        0.4,
        1.8
      );
    if (this.fx.shock) this.fx.shock(x, 0, z, 0.35 + s * 1.5, 1, 0.35, [0.6, 0.7, 0.74]);
  }
  /**
   * Départ d'une pièce lourde : la vitesse (vx, vz) est ajustée pour qu'elle ne retombe ni sur une tour ni sur le QG.
   * On essaie d'autres directions, de préférence le long de la route, et on garde celle qui laisse le plus de place. Résultat dans LOB.
   */
  lob(w, x, y, z, vx, vy, vz, rad) {
    const g = this.h(x, z),
      T = (vy + Math.sqrt(vy * vy + 2 * G * Math.max(0, y - g))) / G,
      v = Math.max(0.3, Math.hypot(vx, vz)),
      u = Math.atan2(w.e.dx, w.e.dz);
    let best = -9;
    for (let i = 0; i < 12; i++) {
      const a = i ? u + (i & 1 ? 0 : Math.PI) + (i - 6) * 0.14 : 0,
        k = i ? v * (i > 6 ? 0.45 : 1) : 1,
        X = i ? Math.sin(a) * k : vx,
        Z = i ? Math.cos(a) * k : vz,
        // point de chute, puis là où elle finit de rouler
        c = Math.min(this.room(x + X * T, z + Z * T), this.room(x + X * T * 1.35, z + Z * T * 1.35)) - rad;
      if (c > best) {
        best = c;
        LOB[0] = X;
        LOB[1] = Z;
      }
      if (best > 0) return LOB;
    }
    return LOB;
  }
  /** distance au bord de la tour la plus proche ou du QG */
  room(x, z) {
    const W = this.world;
    let d = 9;
    if (!W) return d;
    for (const t of W.towers) d = Math.min(d, Math.hypot(t.x - x, t.z - z) - 0.55);
    const q = W.map.hq;
    return q ? Math.min(d, Math.hypot(q.x - x, q.z - z) - 1.1) : d;
  }
  /** une pièce lourde qui touche quand même une tour est repoussée vers la route au lieu d'y rester plantée ; rad : son demi-encombrement (cases) */
  shun(o, rad, dt) {
    const W = this.world;
    if (!W || dt <= 0) return;
    for (const t of W.towers) {
      const a = o.p.x - t.x,
        b = o.p.z - t.z,
        m = 0.5 + rad,
        d = Math.hypot(a, b);
      if (d >= m || o.p.y > this.h(t.x, t.z) + 0.75) continue;
      const ux = d > 0.05 ? a / d : 1,
        uz = d > 0.05 ? b / d : 0,
        k = (m - d) * Math.min(1, dt * 9),
        n = o.v.x * ux + o.v.z * uz,
        y = this.h(o.p.x, o.p.z);
      if (n < 0) {
        if (n < -0.8) o.hits = Math.max(o.hits, 1.3);
        o.v.x -= 1.4 * n * ux;
        o.v.z -= 1.4 * n * uz;
      }
      o.p.x += ux * k;
      o.p.z += uz * k;
      if (o.rest) o.p.y += this.h(o.p.x, o.p.z) - y;
      o.write();
    }
  }
  /** pièce lourde tombée à l'eau : elle s'enfonce ; vrai quand elle a disparu */
  drown(o, dt) {
    if (!o.sunk) {
      if (o.p.y > SURF + 0.12 || !this.soaks(o.p.x, o.p.z)) return false;
      o.sunk = 0.001;
      o.fire = 0;
      this.splash(o.p.x, o.p.z, 0.6);
      this.splash(o.p.x, o.p.z, 0.35);
    }
    o.sunk += dt;
    o.v.multiplyScalar(Math.exp(-dt * 4));
    o.p.x += o.v.x * dt;
    o.p.z += o.v.z * dt;
    o.p.y -= dt * 0.3 * Math.min(1, o.sunk * 2);
    o.write();
    return o.sunk > 3.2;
  }
  sound(x, z, n, v = 0.6) {
    this.onShot && this.onShot(x, z, n, v);
  }
  rootFor(type, x, y, z, yaw, pitch, roll, out) {
    q4.setFromEuler(e3.set(pitch, yaw, roll, 'YXZ'));
    return out.compose(v3.set(x, y, z), q4, sc.setScalar(this.sets[type] ? this.sets[type].scale : S));
  }
  /** état d'animation d'un ennemi (rendu seulement) */
  state(e, s, x, z) {
    const A = GUNS[e.type] || [];
    return {
      x,
      z,
      yaw: e.ryaw ?? 0,
      seen: this.t,
      cut: true,
      dist: e.seed * 9,
      v: 0,
      yr: 0,
      steer: 0,
      p: 0,
      pv: 0,
      r: 0,
      rv: 0,
      h: 0,
      hv: 0,
      bump: 0,
      sp: 0,
      sr: 0,
      sx: 1e9,
      sz: 0,
      ty: [0, 0, 0],
      tw: [0, 0, 0],
      cd: A.map(g => R(0.3, g.wait[1] * 0.7)),
      left: A.map(g => Math.round(R(g.n[0], g.n[1]))),
      mz: 0,
      rec: 0,
      rec2: 0,
      scan: 0,
      tg: null,
      spin: e.seed * 40,
      fl: 1,
      jx: 0,
      jz: 0,
      jy: 0,
      jvx: 0,
      jvz: 0,
      jtx: 0,
      jtz: 0,
      jt: 0,
      reload: 0,
      side: 0, // écart de route pris pour contourner une épave
      sideT: 0,
      up: 0, // le char monte sur une épave
      tilt: 0,
      crew: 0, // part de l'équipage tombée
      fell: 0,
      fr: false, // paralysé par une impulsion, et depuis quand
      frT: -9,
      droop: 0,
      ox: 0, // écart entre deux aéronefs qui se croisent : latéral, vertical
      oy: 0,
      oxT: 0,
      oyT: 0,
      bx: 0, // place avant cet écart
      by: 0,
      bz: 0,
      lean: 0, // pneu éclaté, galet cassé
      cr: 0,
      r0: 0, // sang sous la voie de droite, puis de gauche
      r1: 0,
      root: new M4()
    };
  }

  // ------------------------------------------------ véhicule vivant
  /** nouvelle carte : ornières vierges, phares s'il fait nuit */
  setup(world) {
    this.world = world;
    if (world.map === this.map) return;
    this.map = world.map;
    if (this.ruts) {
      this.group.remove(this.ruts.mesh);
      this.ruts.dispose();
    }
    this.ruts = new Ruts(world.map, this.h);
    this.group.add(this.ruts.mesh);
    const T = TIMES[world.map.level.time];
    this.night = T ? T.night || 0 : 0;
  }
  /** vrai si une sphère est dans le champ de la dernière image rendue (avec une marge pour l'ombre portée) */
  seen(x, y, z, r) {
    if (!this.cam) return true;
    BALL.center.set(x, y, z);
    BALL.radius = r + 0.7;
    return VIEW.intersectsSphere(BALL);
  }
  sync(e, o) {
    const { vis, fr, hpf, r, g, b, world, dt } = o,
      F = this.fx,
      E = e.E,
      t = this.t,
      s = this.sets[e.type];
    if (!s) return;
    let { x, y, z, gy } = o;
    if (world !== this.world || world.map !== this.map) this.setup(world);
    const V = e.vh || (e.vh = this.state(e, s, x, z)),
      D = this.D;
    let sd = e.s;
    e.recoil = Math.max(0, (e.recoil || 0) - dt * 2.4);
    if (!E.fly) {
      // les deux essieux suivent la route : la caisse est sur la corde, elle ne dérape pas et ne sort pas des virages
      const q = Math.hypot(e.x - x, e.z - z),
        P = world.map.paths[e.path];
      if (q < 1) sd -= q;
      // dans une barge, il monte de la cale au pied du capot des moteurs, puis avance : rien ne dépasse derrière la poupe
      const cale = Math.max(0, P.cale + Math.max(0.1, -s.hull.z0 * s.scale - 0.55) - sd) || 0;
      sd += cale;
      V.side += (V.sideT - V.side) * Math.min(1, dt * 1.7);
      P.at(sd + s.fwd, e.lat + V.side, OA);
      P.at(sd - s.aft, e.lat + V.side, OB);
      const ux = OA.x - OB.x,
        uz = OA.z - OB.z,
        l = Math.hypot(ux, uz);
      if (l > 0.12) {
        const k = s.aft / (s.fwd + s.aft),
          ya = this.ground(OA.x, OA.z),
          yb = this.ground(OB.x, OB.z);
        x = OB.x + ux * k;
        z = OB.z + uz * k;
        e.ryaw = Math.atan2(ux, uz);
        // sur une bosse, le milieu de la caisse ne s'enfonce pas
        y = gy = Math.max(yb + (ya - yb) * k, this.ground(x, z) - 0.04);
        V.spT = Math.atan2(yb - ya, l) + V.tilt;
        y += V.up;
      } else y = gy = Math.max(y, this.ground(x, z));
      if (cale > 0) y = gy -= cale * 1.1;
      e.rx = x;
      e.ry = y;
      e.rz = z;
    }
    // vitesse et virage réellement affichés
    let d = Math.hypot(x - V.x, z - V.z);
    if (this.t - V.seen > dt * 1.5 + 0.1 || d > 1.2) {
      // sortie de tunnel : on repart de la pose du moment, sans à-coup
      d = V.yr = V.pv = V.rv = V.hv = 0;
      V.yaw = e.ryaw;
      V.cut = true;
      V.tx = undefined;
      V.rs = undefined;
    }
    V.seen = this.t;
    V.x = x;
    V.z = z;
    V.hp = hpf;
    V.dist += d / s.scale;
    if (dt > 1e-5) {
      const v = V.v;
      V.v += (Math.min(3, d / dt) - V.v) * Math.min(1, dt * 13);
      const dv = V.v - v,
        dy = wrap(e.ryaw - V.yaw);
      V.yaw = e.ryaw;
      V.yr += (dy / dt - V.yr) * Math.min(1, dt * 8);
      if (E.fly) this.fly(e, V, dv, dt);
      else this.ride(e, V, s, dv, dy, dt, x, z);
    }
    if (E.fly) {
      x += V.jx;
      z += V.jz;
      y += V.jy;
      if (SPAN[e.type]) {
        V.bx = x;
        V.by = y;
        V.bz = z;
        this.sky.push(e);
        const k = Math.min(1, dt * 1.6);
        V.ox += (clamp(V.oxT, -0.9, 0.9) - V.ox) * k;
        V.oy += (clamp(V.oyT, -0.25, 0.3) - V.oy) * k;
        x -= e.dz * V.ox;
        z += e.dx * V.ox;
        y += V.oy;
      }
      e.rx = x;
      e.ry = y;
      e.rz = z;
      this.rootFor(e.type, x, y, z, e.ryaw, V.p, V.r, V.root);
      D.pitch = D.roll = D.heave = D.steer = 0;
    } else {
      this.rootFor(e.type, x, y, z, e.ryaw, V.sp, V.sr, V.root);
      D.pitch = V.p;
      D.roll = V.r;
      D.heave = V.h;
      D.steer = V.steer;
      this.live.push(e);
    }
    e.root = V.root;
    if (GUNS[e.type]) this.point(e, V, x, z, dt, fr);
    else V.ty[0] = e.type === 'repair' ? Math.sin(t * 0.5 + e.seed * 20) * 0.12 : 0;
    e.tyaw = V.ty[0];
    D.ty0 = V.ty[0];
    D.ty1 = V.ty[1];
    D.ty2 = V.ty[2];
    D.rec = Math.max(V.rec, e.recoil * 0.8);
    D.rec2 = Math.max(V.rec2, e.recoil * 0.8);
    V.rec *= Math.exp(-dt * 5);
    V.rec2 *= Math.exp(-dt * 5);
    D.spin = V.spin;
    D.rpm = E.fly ? 1 : 0;
    D.dish = fr ? V.dish || 0 : (V.dish = t * 1.6 + e.seed * 9);
    D.lift = 0;
    D.hide = 0;
    if (e.type === 'boss_launcher') {
      // le berceau se dresse avant chaque missile, puis reste vide le temps de recharger
      const k = clamp(1.15 - (e.act || 9) / 2.2, 0, 1);
      if (e.recoil > (V.rc || 0) + 0.3) V.reload = 3.2;
      V.rc = e.recoil;
      V.reload = Math.max(0, V.reload - dt);
      V.lift = (V.lift || 0) + ((V.reload > 1.6 ? 1 : k) - (V.lift || 0)) * Math.min(1, dt * 2.2);
      D.lift = Math.max(1e-4, V.lift * 0.85);
      if (V.reload > 0.4) D.hide = 1 << s.asm.find('missile');
    }
    D.dist = V.dist;
    D.soot = hpf < 0.98 ? 0.1 + Math.pow(1 - hpf, 1.15) * 0.52 : 0;
    D.heat = hpf < 0.22 ? 0.25 : 0;
    D.seed = e.seed;
    D.lost = D.crumple = D.side = D.melt = 0;
    D.hole = NOHOLE;
    D.crew = V.crew;
    D.dead = false;
    // impulsion : les optiques vacillent puis s'éteignent, l'hydraulique lâche et le tube s'abaisse ; tout revient à la remise en route
    if (!!fr !== V.fr) {
      V.fr = !!fr;
      V.frT = t;
    }
    const cut = t - V.frT;
    D.off = cut < 0.45 ? Math.sin(cut * 57 + e.seed * 40) + (fr ? cut : 0.45 - cut) * 3 > 0.35 : V.fr;
    V.droop += ((fr ? 0.13 : 0) - V.droop) * Math.min(1, dt * (fr ? 2.6 : 1.8));
    D.droop = V.droop;
    D.over = null;
    D.r = r;
    D.g = g;
    D.b = b;
    const inside = this.seen(x, y, z, s.hl + (E.fly ? 0.5 : 0.3));
    if (inside) {
      s.draw(V.root, D);
      if (this.night > 0.3 && !E.fly && !e.hid) {
        const m = LAMP[e.type] || LAMP.boss,
          n = s.hull.z1 * s.scale;
        this.lamps.add(
          x + Math.sin(e.ryaw) * n,
          y - Math.sin(V.sp) * n,
          z + Math.cos(e.ryaw) * n,
          e.ryaw,
          m[0] * s.scale,
          m[1] * s.scale,
          fr ? 0.15 : 1,
          Math.tan(V.sp)
        );
      }
    } else if (GUNS[e.type]) s.pose(V.root, D); // les bouches restent justes hors champ
    if (dt <= 0 || e.hid) return; // sous terre : ni tir, ni poussière, ni fumée
    if (vis && GUNS[e.type] && !fr) this.guns(e, V, s, x, z, dt);
    if (!E.fly) this.track(e, V, s, x, z, sd, d);
    if (!vis || !inside) return;
    if (!E.fly) this.wake(e, V, s, gy, x, z, dt);
    else if (e.type === 'heli' || e.type === 'boss_heli') this.wash(x, z, y, E.r, dt);
    // --- dégâts visibles : fumée claire, fumée noire, puis flammes ; un camion perd ses passagers, un pneu éclate
    if (hpf < 0.75) {
      a3.copy(s.eng).applyMatrix4(V.root);
      const k = 0.55 + E.r;
      if (hpf < 0.5) {
        for (let i = many(dt * (hpf < 0.25 ? 15 : 9) * F.k * this.calm); i > 0; i--)
          this.smoke(a3.x, a3.y + 0.04, a3.z, R(-0.1, 0.1), R(0.45, 0.8), R(-0.1, 0.1), 0.09 * k, 0.5 * k, 1.5, hpf < 0.25 ? 0.07 : 0.16, 0.62);
        if (hpf < 0.28)
          for (let i = many(dt * 13 * F.k); i > 0; i--)
            this.flame(a3.x + R(-0.12, 0.12) * k, a3.y - 0.05, a3.z + R(-0.12, 0.12) * k, 0.15 + E.r * 0.28, 0.55, 0, 0.55, 0);
      } else if (Math.random() < dt * 5 * F.k) this.smoke(a3.x, a3.y, a3.z, 0, 0.5, 0, 0.06 * k, 0.32 * k, 1.1, 0.42, 0.4);
      if (e.type === 'truck' && this.onBail && hpf < 0.55 - V.fell * 0.13 && V.fell < 3) {
        // touché : un homme bascule par-dessus la ridelle
        V.fell++;
        V.crew = V.fell / 11;
        const q = Math.random() < 0.5 ? 1 : -1,
          c = Math.cos(e.ryaw),
          n = Math.sin(e.ryaw);
        this.onBail(x - n * 0.4 + c * q * 0.42, z - c * 0.4 - n * q * 0.42, { n: 1, dx: c * q, dz: -n * q, fire: e.burnT > 0 });
      }
      if (s.tread && s.tread.k && hpf < 0.38 && !V.lean) V.lean = (e.seed < 0.5 ? -1 : 1) * (e.type === 'jeep' ? 0.075 : 0.045);
      if (V.lean && V.v > 0.2 && Math.random() < dt * 14 * F.k) {
        const q = Math.sign(V.lean) * s.tread.x * s.scale,
          l = s.tread.z0 * s.scale;
        this.sparks(x + Math.sin(e.ryaw) * l - Math.cos(e.ryaw) * q, gy + 0.03, z + Math.cos(e.ryaw) * l + Math.sin(e.ryaw) * q, 2, 1, 0.03);
      }
    }
    if (e.burnT > 0 && Math.random() < dt * 12 * F.k) this.flame(x + R(-0.5, 0.5) * E.r, y + 0.16, z + R(-0.5, 0.5) * E.r, 0.2, 0.5, 0, 0.6, 0);
    if (fr && t - V.frT < 2.5 && Math.random() < dt * 9 * F.k) {
      a3.copy(s.eng).applyMatrix4(V.root);
      this.smoke(a3.x, a3.y, a3.z, R(-0.05, 0.05), R(0.3, 0.5), R(-0.05, 0.05), 0.06, 0.34 + E.r * 0.3, 1.4, 0.2, 0.5);
    }
    if (fr && Math.random() < dt * 7) this.sparks(x + R(-0.5, 0.5) * E.r, y + 0.28, z + R(-0.5, 0.5) * E.r, 2, 0.9, 0.045, [1.5, 3, 6]);
    // leurres des aéronefs touchés
    if (V.fl > 0) V.fl -= dt;
    else if (/heli|uav|wing/.test(e.type) && world.t - (e.hit ?? -9) < 0.12) {
      V.fl = R(3, 4.6);
      this.flares(x, y, z, e, E.boss ? 9 : e.type === 'uav' ? 4 : 6);
    }
  }
  /** suspension d'un véhicule terrestre */
  ride(e, V, s, dv, dyaw, dt, x, z) {
    const K = RIDE[e.type] || RIDE.boss,
      t = this.t;
    // dévers de la route
    if (V.cut || Math.hypot(x - V.sx, z - V.sz) > 0.12) {
      const W = 0.3,
        c = Math.cos(e.ryaw),
        n = Math.sin(e.ryaw);
      V.sx = x;
      V.sz = z;
      V.srT = this.deck(x, z) !== null ? 0 : Math.atan2(this.h(x + c * W, z - n * W) - this.h(x - c * W, z + n * W), 2 * W);
    }
    const f = V.cut ? 1 : Math.min(1, dt * 7);
    V.cut = false;
    V.sp += (clamp(V.spT || 0, -0.42, 0.42) - V.sp) * f;
    V.sr += (clamp(V.srT || 0, -0.25, 0.25) + V.lean - V.sr) * f;
    // ressorts : l'accélération fait cabrer, le freinage fait plonger, le virage fait rouler
    // (le passage de la course d'entrée à l'allure normale, borné, ne fait pas piquer la caisse du nez)
    V.pv -= clamp(dv, -6 * dt, 6 * dt) * K.soft * 2.1;
    const b = V.bump;
    V.bump = V.dist * 0.16 + e.seed * 31;
    if (Math.floor(b) !== Math.floor(V.bump)) {
      // ornière
      V.pv += R(-0.55, 0.55) * K.bump;
      V.rv += R(-0.6, 0.6) * K.bump;
      V.hv -= R(0.2, 0.7) * K.bump;
    }
    const w = K.w,
      c = 2 * K.z * w,
      rT = clamp(V.v * V.yr * K.roll, -0.12, 0.12),
      buzz = Math.min(1, V.v * 1.5) * K.bump,
      dph = V.dist * 2.1 + e.seed * 50;
    const n = Math.max(1, Math.ceil(dt / 0.02)),
      q = dt / n;
    for (let i = 0; i < n; i++) {
      V.pv += (-w * w * (V.p - Math.sin(dph * 0.83) * 0.011 * buzz) - c * V.pv) * q;
      V.rv += (-w * w * (V.r - rT - Math.sin(dph * 1.13 + 1) * 0.013 * buzz) - c * V.rv) * q;
      V.hv += (-w * w * 2.2 * (V.h - Math.sin(dph) * 0.016 * buzz) - c * 1.5 * V.hv) * q;
      V.p = clamp(V.p + V.pv * q, -0.16, 0.16);
      V.r = clamp(V.r + V.rv * q, -0.16, 0.16);
      V.h = clamp(V.h + V.hv * q, -0.14, 0.14);
    }
    if (V.v < 0.05) V.h += Math.sin(t * 71 + e.seed * 9) * 0.0022; // moteur au ralenti
    // braquage d'après la courbure de la trajectoire
    const wb = s.tread ? (s.tread.z1 - s.tread.z0) * s.scale : 0.5;
    V.steer += (clamp(Math.atan2(wb * V.yr, Math.max(0.15, V.v)) * 1.25, -0.62, 0.62) - V.steer) * Math.min(1, dt * 7);
    if (GUNS[e.type] && V.tg) V.ty[0] -= dyaw; // tourelle stabilisée
  }
  /** vol : inclinaison, micro-corrections des drones */
  fly(e, V, dv, dt) {
    const t = this.t,
      sd = e.seed,
      type = e.type;
    if (type === 'drone') {
      V.jt -= dt;
      if (V.jt <= 0) {
        V.jt = R(0.12, 0.6);
        V.jtx = R(-0.12, 0.12);
        V.jtz = R(-0.12, 0.12);
        V.jty = R(-0.07, 0.07);
      }
      let ax = 0,
        az = 0;
      const m = Math.ceil(dt / 0.02),
        q = dt / m;
      for (let i = 0; i < m; i++) {
        ax = (V.jtx - V.jx) * 130 - V.jvx * 13;
        az = (V.jtz - V.jz) * 130 - V.jvz * 13;
        V.jvx += ax * q;
        V.jvz += az * q;
        V.jx += V.jvx * q;
        V.jz += V.jvz * q;
      }
      V.jy += ((V.jty || 0) - V.jy) * Math.min(1, dt * 7);
      const c = Math.cos(e.ryaw),
        n = Math.sin(e.ryaw),
        k = Math.min(1, dt * 16);
      V.p += (clamp(0.16 + V.v * 0.16 + (ax * n + az * c) * 0.034, -0.6, 0.8) - V.p) * k;
      V.r += (clamp(-(ax * c - az * n) * 0.036 - V.yr * 0.4, -0.75, 0.75) - V.r) * k;
      V.spin += dt * 38;
      return;
    }
    const heli = type === 'heli' || type === 'boss_heli',
      big = e.E.boss ? 0.6 : 1,
      pT = heli ? 0.02 + V.v * 0.24 * big : V.v * 0.03,
      w = 3.4 * big;
    V.pv += dv * (heli ? 0.9 : 0.35);
    V.pv += (w * w * (pT + Math.sin(t * 0.7 + sd * 11) * 0.018 - V.p) - 2 * 0.42 * w * V.pv) * dt;
    V.rv += (w * w * (clamp(-V.yr * (heli ? 0.9 : 1.6), -0.5, 0.5) + Math.sin(t * 0.9 + sd * 7) * 0.05 - V.r) - 2 * 0.5 * w * V.rv) * dt;
    V.p += V.pv * dt;
    V.r += V.rv * dt;
    V.jy = heli ? Math.sin(t * 1.3 + sd * 5) * 0.03 : 0;
    V.spin += dt * (type === 'boss_heli' ? 17 : heli ? 23 : 34);
  }
  /** pointage des tourelles vers la tour la plus proche, avec inertie */
  point(e, V, x, z, dt, fr) {
    const A = GUNS[e.type];
    if (e.aimX !== undefined && (V.ax !== e.aimX || V.az !== e.aimZ)) {
      V.ax = e.aimX;
      V.az = e.aimZ;
      V.aim = 1.4; // tir de neutralisation du boss : la tourelle garde sa cible
    }
    if (V.aim > 0) V.aim -= dt;
    V.scan -= dt;
    if (V.scan <= 0) {
      V.scan = R(0.3, 0.5);
      V.tg = null;
      let b = A[0].rng;
      for (const w of this.world.towers) {
        const d = Math.hypot(w.x - x, w.z - z) - (w === V.last ? 0.5 : 0); // ne change pas de cible pour un rien
        if (d < b && d > 0.3) {
          b = d;
          V.tg = w;
        }
      }
      V.last = V.tg;
    }
    const tx = V.aim > 0 ? V.ax : V.tg ? V.tg.x : null,
      tz = V.aim > 0 ? V.az : V.tg ? V.tg.z : null;
    V.err = tx === null ? 9 : Math.abs(wrap(Math.atan2(tx - x, tz - z) - e.ryaw));
    if (fr) return;
    for (const g of A) {
      if (g.turn === undefined) continue;
      const i = g.ty,
        // dans un tunnel, le canon reste dans l'axe
        to = e.hid ? 0 : tx === null ? Math.sin(this.t * 0.45 + e.seed * 20 + i) * 0.5 : Math.atan2(tx - x, tz - z) - e.ryaw,
        er = wrap(to - V.ty[i]),
        k = tx === null && !e.hid ? 0.35 : 1,
        m = g.turn * 3.2 * dt;
      V.tw[i] += clamp(clamp(er * 5, -g.turn * k, g.turn * k) - V.tw[i], -m, m);
      V.ty[i] = wrap(V.ty[i] + V.tw[i] * dt);
      if (i === 0) V.er0 = Math.abs(er);
      else V['er' + i] = Math.abs(er);
    }
  }
  /** tirs visuels vers la tour visée */
  guns(e, V, s, x, z, dt) {
    const A = GUNS[e.type],
      F = this.fx;
    for (let i = 0; i < A.length; i++) {
      const g = A[i];
      V.cd[i] -= dt;
      const w = V.tg;
      if (V.cd[i] > 0 || !w || e.s < 0.4) continue;
      const err = g.fix ? V.err : ((g.ty ? V['er' + g.ty] : V.er0) ?? 9);
      if (err > (g.fix || 0.07)) continue;
      const n = g.mz[V.mz++ % g.mz.length],
        p = s.point(n, v3);
      if (!p) continue;
      const first = !V.go || !V.go[i];
      (V.go = V.go || [])[i] = true;
      if (--V.left[i] <= 0) {
        V.left[i] = Math.round(R(g.n[0], g.n[1]));
        V.cd[i] = R(g.wait[0], g.wait[1]);
        V.go[i] = false;
      } else V.cd[i] = g.gap;
      if (this.shots < 1) continue;
      this.shots--;
      const c = g.k === 'cannon',
        sp = c ? 0.12 : 0.3,
        px = p.x,
        py = p.y,
        pz = p.z,
        tx = w.x + R(-sp, sp),
        tz = w.z + R(-sp, sp),
        ty = this.h(w.x, w.z) + R(0.15, 0.6),
        L = Math.hypot(tx - px, tz - pz);
      F.enemyShot(px, py, pz, tx, ty, tz, g.k);
      if (first || c) this.sound(px, pz, c ? 'enemy_cannon' : 'enemy_mg', c ? 0.8 : 0.45);
      this.q.push({ t: L / 26, x: tx, y: ty, z: tz, c });
      if (c) {
        const a = Math.atan2(tx - px, tz - pz),
          dx = Math.sin(a),
          dz = Math.cos(a);
        for (let j = many(5 * F.k); j > 0; j--)
          this.smoke(px + dx * 0.1, py, pz + dz * 0.1, dx * R(0.4, 1.8), R(0, 0.25), dz * R(0.4, 1.8), 0.07, 0.34, 0.9, 0.62, 0.5, 2.6);
        this.puffs(px, this.h(px, pz) + 0.04, pz, 0.3, many(4 * F.k));
        F.light && F.light(px, py + 0.2, pz, 9, [1, 0.6, 0.25], 3.2, 0.16);
        if (n === 'muzzle1') V.rec2 = g.rec;
        else V.rec = g.rec;
      } else if (g.rec) V.rec = g.rec;
      if (g.kick) {
        // recul de caisse selon l'axe du tube
        const a = V.ty[g.ty || 0],
          k = (RIDE[e.type] || RIDE.boss).soft * g.kick;
        V.pv -= Math.cos(a) * k * 0.85;
        V.rv += Math.sin(a) * k * 0.95;
        V.hv -= k * 0.12;
      }
    }
  }
  /** empreintes : ruban frais, ornières durables, corps passés sous les chenilles ; sert aussi hors champ */
  track(e, V, s, x, z, sd, d) {
    const T = s.tread;
    if (!T) return;
    const k = s.scale,
      dx = Math.sin(e.ryaw),
      dz = Math.cos(e.ryaw),
      ox = T.x * k;
    V.cr += d;
    if (V.cr > 0.15 && V.v > 0.04) {
      const l = V.cr;
      V.cr = 0;
      V.r0 = Math.max(0, V.r0 - l);
      V.r1 = Math.max(0, V.r1 - l);
      if (this.onCrush && !e.hid)
        for (const q of [1, -1])
          if (this.onCrush(x + dx * s.fwd * 0.7 + dz * ox * q, z + dz * s.fwd * 0.7 - dx * ox * q, T.w * k * 0.5 + 0.05, dx, dz)) {
            if (q > 0) V.r0 = R(1.2, 2.1);
            else V.r1 = R(1.2, 2.1);
            if (T.k) V.hv += 0.5; // la roue saute
          }
      V.ram = (V.ram || 0) + l;
      if (this.onRam && !T.k && V.ram > 0.35) {
        // un char renverse ce qui dépasse sur la route : barrières, poteaux, petits arbres
        V.ram = 0;
        for (const q of [1, -1]) this.onRam(x + dx * s.hl + dz * s.hw * q, z + dz * s.hl - dx * s.hw * q, 0.2, dx, dz);
      }
    }
    if (this.units && this.units.gore === false) V.r0 = V.r1 = 0; // réglage coupé : les chenilles ne portent plus de sang
    const m = V.tx === undefined ? 1 : Math.hypot(x - V.tx, z - V.tz),
      r0 = Math.min(1, V.r0 * 0.8),
      r1 = Math.min(1, V.r1 * 0.8);
    if (m > 0.55 || (m > 0.17 && (r0 || r1 || Math.abs(dx * V.tdz - dz * V.tdx) > 0.07))) {
      const hw = (T.x + T.w / 2) * k,
        inner = clamp((T.x - T.w / 2) / (T.x + T.w / 2), 0, 0.95);
      V.wet = this.wet(x, z);
      V.deck = this.deck(x, z) !== null;
      if (V.wet || V.deck) {
        // pas d'empreinte dans l'eau (débarquement : gerbes et sillage) ni sur un plancher
        V.tx = x;
        V.tz = z;
        V.tdx = dx;
        V.tdz = dz;
        V.wet && this.fx.shock && this.fx.shock(x, 0, z, T.x * k * R(4, 6), 1, 0.35, [0.6, 0.7, 0.74]);
      } else {
        this.trails.add(V, x, z, dx, dz, hw, inner, T.k, (T.k ? 0.22 : 0.17) * k, T.k ? 0.5 : 0.66, this.t, r0, r1);
        const s1 = sd - s.aft;
        if (V.rs !== undefined && !e.hid) this.ruts.add(e.path, V.rs, s1, T.k, T.k ? 0.13 : e.E.boss ? 0.5 : 0.24, r0, r1);
        V.rs = s1;
      }
    }
  }
  /** poussière : deux filets derrière les roues */
  wake(e, V, s, gy, x, z, dt) {
    const T = s.tread,
      K = RIDE[e.type] || RIDE.boss,
      F = this.fx;
    if (!T || V.v <= 0.06) return;
    const k = s.scale,
      dx = Math.sin(e.ryaw),
      dz = Math.cos(e.ryaw),
      ox = T.x * k,
      wet = V.wet,
      c = wet ? FOAM : this.dustCol(),
      f = Math.min(1.35, V.v * 1.9) * K.dust * (V.deck ? 0.3 : 1);
    for (let i = many(dt * 15 * F.k * Math.min(1.4, f) * this.calm); i > 0; i--) {
      const d = Math.random() < 0.5 ? -1 : 1,
        bz = (Math.random() < 0.84 ? T.z0 : T.z1 * R(-0.4, 1)) * k - 0.08,
        px = x + dx * bz + dz * ox * d,
        pz = z + dz * bz - dx * ox * d,
        u = R(0.8, 1.25);
      this.smoke(
        px,
        wet ? 0.05 : gy + 0.05,
        pz,
        -dx * 0.2 * V.v + dz * d * R(0, 0.16),
        wet ? 0.03 : R(0.1, 0.3) * (0.6 + f * 0.4),
        -dz * 0.2 * V.v - dx * d * R(0, 0.16),
        0.07 * u,
        (0.2 + 0.24 * f) * u,
        1 + 0.5 * f,
        c,
        wet ? 0.42 : 0.17 + 0.07 * f - (0.06 + 0.02 * f) * this.pale,
        1.1,
        wet ? 0 : 0.35,
        wet ? 1 : 0
      );
    }
    // gaz d'échappement à l'accélération
    if (V.pv < -0.25 && Math.random() < dt * 9 * F.k) {
      a3.copy(s.eng).applyMatrix4(V.root);
      this.smoke(a3.x, a3.y, a3.z, -dx * 0.2, R(0.25, 0.5), -dz * 0.2, 0.05, 0.3, 0.9, 0.13, 0.4);
    }
  }
  /** souffle du rotor au sol : poussière ou embruns qui s'écartent */
  wash(x, z, y, r, dt) {
    const F = this.fx;
    // sur l'eau : rides qui s'élargissent sous l'appareil
    if (F.shock && Math.random() < dt * 5 && this.wet(x, z))
      F.shock(x, Math.max(this.h(x, z), -0.05) + 0.03, z, r * R(2.2, 3.4), 0.8, 0.3, [0.55, 0.66, 0.7]);
    for (let i = many(dt * 36 * F.k); i > 0; i--) {
      const a = R(0, 6.28),
        d = r * R(0.6, 1.5),
        px = x + Math.cos(a) * d,
        pz = z + Math.sin(a) * d,
        w = this.wet(px, pz),
        v = R(0.9, 1.7) * (w ? 1.3 : 0.7 + r * 0.5);
      this.smoke(
        px,
        w ? Math.max(this.h(px, pz), -0.05) + 0.03 : this.h(px, pz, y) + 0.09,
        pz,
        Math.cos(a + 0.5) * v,
        w ? R(0.02, 0.12) : R(0.05, 0.25),
        Math.sin(a + 0.5) * v,
        w ? 0.14 : 0.1,
        0.4 + r * 0.42,
        1,
        w ? MIST : this.dustCol(),
        w ? 0.24 : 0.36,
        1.5,
        0,
        1
      );
    }
  }
  flares(x, y, z, e, n) {
    const F = this.fx;
    for (let i = 0; i < n; i++) {
      const d = i % 2 ? 1 : -1,
        s = R(0.9, 1.9),
        q = F.glow.add({
          x,
          y: y - 0.05,
          z,
          vx: e.dz * d * s - e.dx * 0.5 + R(-0.3, 0.3),
          vy: R(0.1, 1.1),
          vz: -e.dx * d * s - e.dz * 0.5 + R(-0.3, 0.3),
          grav: 1.7,
          drag: 0.7,
          life: R(1, 1.5),
          s0: 0.11,
          s1: 0.07,
          r: 5.4,
          g: 3.4,
          b: 1.8,
          fout: 0.25
        });
      if (q) this.bits.push(q);
    }
    if (this.bits.length > 60) this.bits.splice(0, this.bits.length - 60);
  }

  // ------------------------------------------------ destruction
  /** pièces projetées autour d'un point ; dir : sens du coup ; n : nombre ; f : force */
  burst(w, x, y, z, n, f, dx = 0, dz = 0, kinds) {
    const c = w.tint,
      k = w.s.scale,
      K = kinds || (w.s.belts.length ? [D_PLATE, D_LINKS, D_CHUNK, D_BEAM, D_PANEL] : [D_PLATE, D_PANEL, D_CHUNK, D_BEAM]);
    for (let i = many(n * (0.35 + 0.65 * this.fx.k)); i > 0; i--) {
      const kind = K[(Math.random() * K.length) | 0],
        a = R(0, 6.28),
        v = R(0.5, 2.3) * f,
        u = R(0.3, 0.8) * R(0.55, 1),
        h = R(0.16, 0.8);
      this.shards.add(
        kind,
        x + R(-0.15, 0.15),
        y + R(0, 0.15),
        z + R(-0.15, 0.15),
        Math.cos(a) * v + dx * 1.5 * f,
        R(1.4, 4) * Math.sqrt(f),
        Math.sin(a) * v + dz * 1.5 * f,
        u * k * (w.big ? 1.5 : w.E.r < 0.3 ? 0.5 : 1.15),
        [c[0] * h, c[1] * h, c[2] * h],
        Math.random() < 0.45 ? R(0.5, 1.4) : 0
      );
    }
  }
  /** détache une pièce du modèle (tourelle, rotor, antenne) qui devient un corps libre */
  tear(w, k, vx, vy, vz, spin) {
    if (k < 0 || w.over[k] || (w.hide >> k) & 1) return null;
    this.fill(w);
    w.s.pose(w.root, this.D);
    const r = w.s.rigs[k],
      b = (r && r.box) || { x0: -0.4, x1: 0.4, y0: -0.2, y1: 0.4, z0: -0.4, z1: 0.6 },
      p = corners(b),
      mz = w.s.asm.pts.muzzle0;
    if (mz && mz.part === k && mz.pos.z > b.z1) p.push(mz.pos.clone());
    const o = new Rigid(w.s.wm[k], w.s.scale, new V3((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), p);
    o.rad = clamp(Math.max(b.x1 - b.x0, b.z1 - b.z0) * 0.5 * w.s.scale, 0.12, 0.7);
    o.part = k;
    const q = this.lob(w, o.p.x, o.p.y, o.p.z, vx, vy, vz, o.rad);
    o.v.set(q[0], vy, q[1]);
    const a = R(0, 6.28);
    o.w.set(Math.cos(a) * spin, R(-2, 2), Math.sin(a) * spin);
    o.fire = R(1.2, 2.4);
    w.over[k] = o.m;
    w.free.push(o);
    if (w.s.asm.parts[k].kind === T_TUR) {
      w.crew = 1; // le chef de char ou le tireur était dedans
      if (!w.E.fly) this.obstacle(w, o, b, !w.s.belts.length);
    }
    return o;
  }
  kill(e, ev) {
    const s = this.sets[e.type];
    if (!s) return;
    if (e.hid) return this.muffled(e);
    const F = this.fx,
      E = e.E,
      x = e.rx ?? e.x,
      z = e.rz ?? e.z,
      y = e.ry ?? this.h(x, z),
      V = e.vh || this.state(e, s, x, z),
      u = s.mat.userData.u,
      amt = u ? u.uTintAmt.value * 0.6 : 0,
      tc = u ? u.uTint.value : C.set(0.3, 0.3, 0.3),
      W = ev.w || '',
      dt = ev.dt || 'he',
      near = ev.near ?? 0.5,
      pow = Math.min(3, ev.pow ?? 0.5),
      big = HIT.test(W) || dt === 'he',
      huge = HUGE.test(W),
      force = big ? clamp(0.6 + 0.35 * near + 0.2 * pow, 0.6, 1.5) * (huge ? 1.3 : 1) : 0.35 + 0.1 * pow,
      rate = 0.55 + 0.45 * F.k;
    const dx = ev.dx ?? 0,
      dz = ev.dz ?? 0;
    const w = {
      e,
      s,
      V,
      E,
      big: E.boss,
      x,
      y,
      z,
      yaw: e.ryaw ?? 0,
      t: 0,
      T: (E.boss ? 110 : E.fly ? 70 : R(90, 125)) * rate,
      root: new M4(),
      mode: E.fly ? 'air' : 'slide',
      v: e.v || V.v || 0,
      yv: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      pitch: V.p,
      roll: V.r,
      p: V.p,
      pv: V.pv,
      r: V.r,
      rv: V.rv,
      h: V.h,
      hv: V.hv,
      sag: 0,
      sagr: 0,
      soot: Math.max(0.35, this.D.soot),
      heat: 1,
      lost: 0,
      crumple: 0,
      crew: V.crew,
      trk: 0,
      melt: 0,
      hole: null,
      jet: 0,
      hide: 0,
      over: {},
      free: [],
      ob: [],
      q: [],
      dx,
      dz,
      rpm: E.fly ? 1 : 0,
      spin: V.spin,
      hatch: s.hatch,
      tint: [0.085 + tc.r * 0.3 * amt, 0.088 + tc.g * 0.3 * amt, 0.092 + tc.b * 0.3 * amt]
    };
    if (e.vis === false && !(e.reveal > 0)) w.soot = 0.6;
    this.rootFor(e.type, x, y, z, w.yaw, E.fly ? w.pitch : V.sp, E.fly ? w.roll : V.sr, w.root);
    this.wrecks.push(w);
    const cy = y + s.hull.y1 * s.scale * 0.6,
      // sens du coup dans le repère de la caisse
      lx = Math.cos(w.yaw) * dx - Math.sin(w.yaw) * dz,
      lz = Math.sin(w.yaw) * dx + Math.cos(w.yaw) * dz;
    w.lx = lx;
    w.lz = lz;
    // secousse de la caisse sous le coup
    w.pv += lz * force * 1.3;
    w.rv -= lx * force * 1.5;
    if (!E.fly) this.obstacle(w, null, s.hull, e.type === 'jeep');
    if (E.fly) this.killAir(w, ev, big, force, dx, dz);
    else if (E.boss) this.killBoss(w);
    else {
      const heavy = E.cls === 'heavy' || e.type === 'repair',
        truck = s.rear > 0,
        pierce = PIERCE.test(W) || dt === 'ap',
        fire = dt === 'fire',
        rnd = Math.random();
      // les passagers sont de vrais ennemis, que la règle du jeu fait descendre : ils ne sont plus dans la caisse
      if (E.drops) w.crew = 1;
      if (pierce && !huge) this.pierce(w, lx, lz, heavy);
      if (heavy) {
        if (big) {
          this.burst(w, x, cy, z, huge ? 14 : 6, 0.75 + force * 0.5, dx, dz);
          this.sparks(x, cy, z, 16, 3 * force, 0.06);
        }
        if (huge) {
          // charge énorme : tout saute d'un coup, la caisse décolle et peut finir sur le toit
          w.crew = 1;
          w.hole = this.gash(w, 1.15);
          w.q.push([0.03, 'toss', 1.45], [R(0.4, 0.8), 'det'], [R(1, 2), 'blast'], [R(2.4, 4), 'det']);
          if (rnd < 0.6) w.q.push([0.05, 'heave']);
          this.links(w, rnd < 0.5 ? 1 : -1);
        } else if (big && rnd < (pierce ? 0.42 : 0.3)) {
          // soute à munitions touchée : la tourelle part aussitôt
          w.crew = 1;
          const d = R(0.03, 0.14);
          w.q.push([d, 'toss', 1.15], [d + R(0.5, 1), 'det'], [d + R(1.2, 2.4), 'det'], [d + R(2.6, 4.5), 'det'], [d + R(5, 9), 'det']);
        } else if (big) {
          // immobilisé, chenille cassée ; l'équipage saute, les munitions cuisent par les trappes puis tout part
          if (!pierce || rnd > 0.7) this.links(w, lx > 0 ? -1 : 1);
          const d = R(1.5, 3.2);
          w.q.push([R(0.2, 0.5), 'bail', Math.random() < 0.6], [R(0.7, 1), 'jets', d + 0.6]);
          w.q.push([d + 0.8, rnd < 0.82 ? 'toss' : 'rip'], [d + R(1.6, 2.4), 'det'], [d + R(3, 4.5), 'det'], [d + R(6, 10), 'det']);
        } else {
          w.v *= 0.85;
          const d = R(1.8, 3.4);
          w.q.push([R(0.1, 0.4), 'bail', fire || rnd < 0.4], [R(0.6, 0.9), 'jets', d]);
          w.q.push([d + 0.8, rnd < 0.5 ? 'toss' : 'rip'], [d + R(2, 3), 'det'], [d + R(3.6, 5), 'det']);
        }
      } else if (truck) {
        const split = huge || (big && rnd < (pierce ? 0.45 : 0.3 + 0.45 * force * Math.max(near, 0.5)));
        if (big) {
          this.burst(w, x, cy, z, huge ? 14 : 8, 0.75 + force * 0.5, dx, dz);
          this.sparks(x, cy, z, 14, 3 * force, 0.06);
        }
        if (split) {
          w.q.push([0.02, 'split', force], [R(0.5, 1.1), 'fuel'], [R(1.6, 2.6), 'det'], [R(3, 5), 'det']);
          this.wheel(w, 2);
        } else if (big) {
          if (Math.random() < 0.75) this.flip(w, dx, dz, force * 0.9, pierce ? 0.8 : 1);
          else w.hole = w.hole || this.gash(w, 0.9);
          w.q.push([R(0.05, 0.2), 'fuel'], [R(0.8, 1.6), 'fuel'], [R(2.2, 4), 'det']);
        } else {
          w.lost = fire ? 0 : 0.2;
          w.yv = R(0.4, 1.1) * (rnd < 0.5 ? -1 : 1);
          this.sparks(x, cy, z, fire ? 4 : 18, 2.2, 0.05);
          this.burst(w, x, cy, z, 3, 0.55, dx, dz);
          if (w.lost) this.wheel(w, 1);
          if (w.v > 0.45 && rnd > 0.6 && !fire) w.q.push([R(0.3, 0.6), 'roll']);
          w.q.push([R(0.1, 0.3), 'bail', fire], [R(0.8, 1.4), 'fuel'], [R(2, 3.4), 'fuel'], [R(4, 6), 'det']);
        }
        if (split || big) w.q.push([R(0.06, 0.16), 'bail', true]);
      } else if (big) {
        // une auto ou un blindé léger est soulevé par l'explosion
        const jeep = e.type === 'jeep',
          flip = jeep ? 0.94 : huge ? 1 : pierce ? 0.35 : 0.62;
        if (jeep || !E.drops) w.q.push([0.04, 'bail', rnd < 0.6]);
        if (Math.random() < flip * Math.min(1, force))
          this.flip(w, dx, dz, force * (jeep ? (huge ? 1.7 : 1.2) : huge ? 1.15 : 0.85), pierce ? 0.8 : 1);
        else if (!pierce) w.q.push([0.05, 'rip']);
        if (huge) w.hole = this.gash(w, jeep ? 1 : 1.2);
        this.burst(w, x, cy, z, huge ? 15 : 9, 0.75 + force * 0.5, dx, dz);
        this.sparks(x, cy, z, 16, 3 * force, 0.06);
        w.q.push([R(0.05, 0.2), 'fuel'], [R(1, 2), 'det'], [R(2.2, 4), 'det']);
        if (s.tur >= 0 && Math.random() < 0.8) w.q.push([R(0.02, 0.1), 'gun']);
        if (!jeep) w.q.push([R(0.4, 0.8), 'jets', R(0.8, 1.8)]);
        if (E.drops) w.q.push([0.1, 'bail', true]);
      } else {
        // criblé de balles : pneus éclatés, embardée, puis le réservoir prend feu
        const jeep = e.type === 'jeep';
        w.lost = /minigun|gatling|mg|sniper/.test(W) && rnd < 0.6 ? 0.2 : 0;
        w.yv = R(0.5, 1.6) * (Math.random() < 0.5 ? -1 : 1);
        w.q.push([R(0.05, 0.3), 'bail', fire || Math.random() < 0.3]);
        if (jeep && w.v > 0.6 && Math.random() < 0.45) w.q.push([R(0.25, 0.5), 'roll']);
        this.sparks(x, cy, z, fire ? 4 : 18, 2.2, 0.05);
        this.burst(w, x, cy, z, 3, 0.55, dx, dz);
        if (w.lost) this.wheel(w, 1);
        w.q.push([R(0.75, 1.3), 'fuel'], [R(1.8, 3.4), jeep ? 'det' : 'rip'], [R(4, 6), 'det']);
      }
    }
    if (this.solo) {
      // le coup fatal : gros calibre = déflagration, balles = étincelles et départ de feu, laser et IEM = arcs
      const s = E.fly ? 0.35 + E.r * 0.8 : 0.45 + E.r * 1.25,
        f = E.boss ? 1.25 : big ? 0.7 + 0.4 * Math.min(1.25, force) : dt === 'fire' ? 0.35 : 0.5;
      this.boom(x, E.fly ? y : cy - 0.1, z, s * f, E.fly, big ? undefined : 'fuel');
      if (F.light && !E.fly) F.light(x, y + 0.8, z, 26 * s * f, [1, 0.55, 0.2], 7 * s, 0.5);
      if (dt === 'energy') this.sparks(x, cy, z, 14, 2, 0.05, [1.6, 3.2, 7]);
    }
    w.q.sort((a, b) => a[0] - b[0]);
    // l'épave finit sur un bas-côté plutôt qu'au milieu de la route
    const lat = e.dx * dz - e.dz * dx;
    w.side = Math.abs(lat) > 0.35 ? Math.sign(lat) : e.lat >= 0 ? 1 : -1;
    // les plus anciennes carcasses laissent la place : 14 au plus en qualité haute
    const max = Math.round(5 + 9 * F.k);
    let n = -max;
    for (const o of this.wrecks) if (!(o.E.fly && o.E.r < 0.3)) n++;
    for (const o of this.wrecks) if (n > 0 && !(o.E.fly && o.E.r < 0.3) && n-- > 0) o.T = Math.min(o.T, Math.max(o.t, 2.5));
  }
  /** flèche ou charge creuse : trou rougi à l'entrée, métal en fusion soufflé de l'autre côté */
  pierce(w, lx, lz, heavy) {
    const { s } = w,
      b = s.hull,
      F = this.fx,
      l = Math.hypot(lx, lz) || 1,
      ux = lx / l,
      uz = lz / l,
      cx = 0,
      cz = (b.z0 + b.z1) / 2,
      // sortie du cadre dans la direction donnée
      k = Math.min(Math.abs(ux) > 1e-3 ? (b.x1 * 0.94) / Math.abs(ux) : 99, Math.abs(uz) > 1e-3 ? ((b.z1 - b.z0) * 0.47) / Math.abs(uz) : 99),
      y = b.y0 + (b.y1 - b.y0) * R(0.55, 0.78);
    w.hole = [cx - ux * k, y, cz - uz * k + R(-0.3, 0.3), heavy ? 0.36 : 0.5];
    w.melt = 1;
    const dx = w.dx,
      dz = w.dz;
    a3.set(w.hole[0], y, w.hole[2]).applyMatrix4(w.root);
    const ix = a3.x,
      iy = a3.y,
      iz = a3.z;
    a3.set(cx + ux * k, y - 0.1, cz + uz * k).applyMatrix4(w.root);
    const ox = a3.x,
      oy = a3.y,
      oz = a3.z,
      gy = this.h(ox, oz) + 0.012;
    // entrée : gerbe courte qui revient vers le tireur ; sortie : long jet incandescent
    for (const [px, py, pz, d, n, v0, v1, sp] of [
      [ix, iy, iz, -1, 16, 1.5, 4.5, 0.75],
      [ox, oy, oz, 1, 60, 3, 11, 0.24]
    ])
      for (let i = many(n * (0.4 + 0.6 * F.k)); i > 0; i--) {
        const v = R(v0, v1),
          hot = R(0.6, 1);
        F.spark.add({
          x: px,
          y: py,
          z: pz,
          vx: (dx * d + R(-sp, sp)) * v,
          vy: R(-0.12, 0.5) * v * (d > 0 ? 0.7 : 1) + 0.4,
          vz: (dz * d + R(-sp, sp)) * v,
          grav: 6.5,
          drag: 1.3,
          life: R(0.4, 1.15),
          s0: R(0.024, 0.055),
          s1: 0.01,
          gy,
          r: 11 * hot,
          g: 7 * hot * hot,
          b: 3 * hot * hot * hot,
          fout: 0.5
        });
      }
    F.glow.add({ x: ix, y: iy, z: iz, s0: 0.75, s1: 0.3, life: 0.16, r: 7, g: 5, b: 3, fout: 0.8 });
    F.glow.add({ x: ox + dx * 0.15, y: oy, z: oz + dz * 0.15, s0: 1, s1: 0.4, life: 0.2, r: 6, g: 3.4, b: 1.4, fout: 0.8 });
    for (let i = many(6 * F.k); i > 0; i--)
      this.smoke(ox, oy, oz, dx * R(0.5, 2.6), R(0, 0.4), dz * R(0.5, 2.6), 0.07, R(0.3, 0.5), 1.1, 0.4, 0.5, 2.4);
  }
  /** déchirure de la caisse, du côté du coup */
  gash(w, r) {
    const b = w.s.hull,
      sx = -Math.sign(w.lx || R(-1, 1));
    return [b.x1 * 0.85 * sx, b.y0 + (b.y1 - b.y0) * R(0.65, 0.95), R(b.z0, b.z1) * 0.55, r * R(0.85, 1.1)];
  }
  /** chenille cassée : le train de roulement se vide, la bande reste étalée derrière */
  links(w, side) {
    const s = w.s,
      k = s.scale;
    if (!s.belts.length || w.trk) return;
    w.trk = side;
    w.sagr -= side * 0.05;
    w.yv = side * R(0.5, 1.1);
    const X = s.tread.x * side,
      n = Math.round((s.belts[0].z1 - s.belts[0].z0) / 0.95);
    for (let i = 0; i < n; i++) {
      a3.set(X + R(-0.1, 0.1) + side * i * i * 0.03, 0.12, s.belts[0].z0 - 0.6 - i * 0.72 + 1.6).applyMatrix4(w.root);
      const o = this.shards.add(D_LINKS, a3.x, a3.y, a3.z, R(-0.12, 0.12), R(0, 0.4), R(-0.12, 0.12), 0.42 * k, LINK, 0, 60);
      o.q.setFromEuler(e3.set(R(-0.1, 0.1), w.yaw + Math.PI / 2 + R(-0.22, 0.22) + side * i * 0.05, R(-0.12, 0.12), 'YXZ'));
      o.w = 0;
    }
  }
  /** véhicule détruit dans un tunnel : rien à voir, sinon le souffle qui ressort par la bouche la plus proche */
  muffled(e) {
    let b = null,
      d = 1e9;
    for (const t of (this.world && this.world.map.tunnels) || [])
      for (const o of t.ends) {
        const l = Math.hypot(o.x - e.x, o.z - e.z);
        if (l < d) {
          d = l;
          b = o;
        }
      }
    if (!b) return;
    const y = this.h(b.x, b.z);
    for (let i = many(16 * this.fx.k); i > 0; i--) {
      const v = R(0.5, 2.4),
        s = R(-0.35, 0.35);
      this.smoke(b.x - b.dz * s, y + R(0.15, 0.7), b.z + b.dx * s, b.dx * v, R(0.1, 0.5), b.dz * v, 0.2, R(0.6, 1), 2.2, R(0.1, 0.24), 0.6, 1.4);
    }
    for (let i = many(5 * this.fx.k); i > 0; i--)
      this.flame(b.x + R(-0.2, 0.2), y + R(0.1, 0.5), b.z + R(-0.2, 0.2), R(0.25, 0.45), 0.45, b.dx * R(0.8, 2), 0.3, b.dz * R(0.8, 2));
  }
  killAir(w, ev, big, force, dx, dz) {
    const { x, y, z, E, s, e } = w,
      F = this.fx,
      P = s.asm.parts,
      ix = f => P.findIndex(p => p.kind === f);
    w.vx = e.dx * w.v;
    w.vz = e.dz * w.v;
    w.soot = 0.5;
    w.heat = 0.6;
    if (e.type === 'drone') {
      // boule de feu et débris
      this.burst(w, x, y, z, 5, 0.75, dx * 0.7, dz * 0.7, [D_BEAM, D_BEAM, D_CHUNK, D_PLATE]);
      this.sparks(x, y, z, 10, 2.2, 0.05);
      for (let i = many(5 * F.k); i > 0; i--) this.flame(x + R(-0.1, 0.1), y, z + R(-0.1, 0.1), R(0.2, 0.36), 0.45, R(-0.4, 0.4), 0.3, R(-0.4, 0.4));
      if (big && force > 1) w.end = true;
      else this.tumble(w, dx * force * 1.2 + w.vx * 0.7, R(0.2, 1), dz * force * 1.2 + w.vz * 0.7, R(6, 13));
      return;
    }
    const heli = ix(T_SPIN) >= 0;
    if (E.boss) {
      w.sink = 0.5; // vitesse de chute, augmentée étape par étape
      w.q.push([0.15, 'det'], [0.45, 'det'], [0.75, 'fail'], [0.8, 'blast'], [1.15, 'det'], [1.5, 'blast'], [1.85, 'det'], [2.2, 'det']);
      w.spinT = heli ? 2.1 : 0.7;
      w.down = heli ? 0.55 : 0.8;
      return;
    }
    this.burst(w, x, y, z, big ? 9 : 5, 0.8 * force + 0.3, dx, dz);
    if (heli && !(big && (ev.pow > 1.3 || force > 1.35))) {
      // rotor de queue perdu : vrille jusqu'au sol
      const k = ix(T_TAIL);
      if (k >= 0) this.tear(w, k, -e.dx * 1.2 + R(-0.8, 0.8), R(1, 2.2), -e.dz * 1.2 + R(-0.8, 0.8), R(12, 20));
      w.spinT = R(6, 8) * (Math.random() < 0.5 ? -1 : 1);
      w.down = R(1.5, 2.1);
      w.q.push([R(0.4, 0.7), 'det']);
    } else {
      if (heli) this.blades(w);
      w.hide |= P.reduce((m, p, i) => m | (p.kind && p.kind <= T_PROP ? 1 << i : 0), 0);
      this.boom(x, y, z, 0.7 + E.r, true);
      w.air2 = true;
      this.tumble(w, w.vx * 1.4 + dx * force * 0.7, heli ? 0.4 : 0.7, w.vz * 1.4 + dz * force * 0.7, heli ? R(2, 4) : R(4, 7));
    }
  }
  killBoss(w) {
    const { s, e } = w,
      P = s.asm.parts;
    // détonations par étapes, de plus en plus fortes, puis tout saute
    let t = 0.3;
    for (let i = 0; i < 8; i++) {
      w.q.push([t, i % 3 === 2 ? 'blast' : 'det']);
      t += R(0.2, 0.36);
    }
    w.q.push([0.5, 'jets', 2.2]);
    if (e.type === 'boss_train')
      w.q.push([1.1, 'part', P.findIndex(p => p.name === 'turret3')], [1.7, 'part', P.findIndex(p => p.name === 'turret2')]);
    if (e.type === 'boss_launcher') w.q.push([1.5, 'part', P.findIndex(p => p.name === 'missile')]);
    w.q.push([2.75, 'final'], [3.4, 'det'], [4.2, 'blast'], [5.4, 'det'], [7, 'det']);
    w.v *= 0.6;
  }
  /** passe l'épave en corps rigide */
  tumble(w, vx, vy, vz, spin, ax, az) {
    const b = w.split ? w.s.front : w.s.hull,
      o = new Rigid(w.root, w.s.scale, new V3(0, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2), corners(b));
    o.v.set(vx, vy, vz);
    const a = R(0, 6.28);
    if (ax === undefined) o.w.set(Math.cos(a) * spin, R(-0.4, 0.4) * spin, Math.sin(a) * spin);
    else o.w.set(ax * spin, R(-1.4, 1.4), az * spin);
    w.body = o;
    w.mode = 'rigid';
    if (w.ob[0]) w.ob[0].o = o;
  }
  flip(w, dx, dz, f, k) {
    // bascule dans le sens du coup : axe horizontal perpendiculaire
    w.v *= 0.5;
    this.tumble(w, dx * 1.15 * f + w.e.dx * w.v, R(1.9, 2.6) * f * k, dz * 1.15 * f + w.e.dz * w.v, R(3.6, 5.6) * f, dz, -dx);
    w.lost = 0.25;
    this.wheel(w, 1 + (Math.random() < 0.6 ? 1 : 0));
  }
  /** roues arrachées ; galets : aussi ceux d'un engin chenillé, quand il saute pour de bon */
  wheel(w, n, galets = false) {
    const s = w.s;
    if (!s.wheels.length || (s.belts.length && !galets)) return;
    for (let i = 0; i < n; i++) {
      const q = s.wheels[(Math.random() * s.wheels.length) | 0];
      a3.set(q.x, q.y, q.z).applyMatrix4(w.root);
      const d = Math.sign(q.x),
        rx = Math.cos(w.yaw) * d,
        rz = -Math.sin(w.yaw) * d;
      const o = this.shards.add(
        D_WHEEL,
        a3.x,
        a3.y + 0.05,
        a3.z,
        rx * R(0.8, 2) + R(-0.6, 0.6),
        R(1.8, 3.6),
        rz * R(0.8, 2) + R(-0.6, 0.6),
        s.wr * s.scale,
        [0.6, 0.6, 0.62],
        Math.random() < 0.5 ? 1.2 : 0,
        13
      );
      o.w = R(10, 20);
    }
  }
  blades(w) {
    const P = w.s.asm.parts;
    P.forEach((p, k) => {
      if (p.kind !== T_SPIN || (w.hide >> k) & 1) return;
      w.hide |= 1 << k;
      const r = p.disc.r * w.s.scale;
      a3.setFromMatrixPosition(p.world).applyMatrix4(w.root);
      const o = { x: a3.x, y: a3.y, z: a3.z };
      const n = 2 + ((Math.random() * 2) | 0);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.28 + R(0, 1.2),
          v = R(2, 4.2);
        const q = this.shards.add(
          D_BLADE,
          o.x + Math.cos(a) * r * 0.5,
          o.y,
          o.z + Math.sin(a) * r * 0.5,
          -Math.sin(a) * v + Math.cos(a) * 0.8,
          R(0.8, 2.6),
          Math.cos(a) * v + Math.sin(a) * 0.8,
          r * R(0.17, 0.34),
          [1, 1, 1],
          0,
          12
        );
        q.q.setFromAxisAngle(b3.set(0, 1, 0), -a);
        q.ax.set(R(-0.3, 0.3), 1, R(-0.3, 0.3)).normalize();
        q.w = R(12, 22);
      }
    });
  }
  /** kind : 'he' (brisant) ou 'fuel' (boule de feu grasse) ; sub : détonation secondaire, sans nouveau cratère. La fumée durable vient de l'épave. */
  boom(x, y, z, s, air = false, kind = undefined, sub = false) {
    kind = kind || (Math.random() < (s > 0.6 ? 0.55 : 0.3) ? 'fuel' : 'he');
    // la boule de feu part de la caisse et non du sol, qui la couperait net
    this.fx.explosion(x, kind === 'fuel' ? y + 0.26 * s : y, z, s, { air: air || this.deck(x, z) !== null, kind, nodec: sub, col: 0 });
  }
  /** une étape de la destruction */
  stage(w, k, a) {
    const s = w.s,
      F = this.fx,
      E = w.E,
      b = s.hull,
      pt = (fx, fy, fz) =>
        a3.set(b.x0 + (b.x1 - b.x0) * fx, b.y0 + (b.y1 - b.y0) * fy, b.z0 + (b.z1 - b.z0) * fz).applyMatrix4(w.body ? w.body.m : w.root);
    if (k === 'jets') {
      w.jet = Math.max(w.jet, a);
      return;
    }
    if (k === 'bail') {
      // l'équipage quitte l'engin, parfois en torche
      const n = w.e.type === 'truck' ? 2 : E.cls === 'heavy' || E.boss ? 3 : 2,
        d = Math.random() < 0.5 ? 1 : -1;
      if (w.crew >= 1 && !E.drops) return;
      w.crew = 1;
      if (this.onBail && !this.wet(w.x, w.z))
        this.onBail(w.x + Math.cos(w.yaw) * d * s.hw * 0.8, w.z - Math.sin(w.yaw) * d * s.hw * 0.8, {
          n,
          dx: w.dx * 0.6 + Math.cos(w.yaw) * d * 0.6,
          dz: w.dz * 0.6 - Math.sin(w.yaw) * d * 0.6,
          fire: !!a
        });
      return;
    }
    if (k === 'heave') {
      // la caisse d'un char, délestée de sa tourelle, est soulevée et bascule
      if (!w.body) this.tumble(w, w.dx * 0.7, R(1.7, 2.4), w.dz * 0.7, R(1.8, 3.1), w.dz, -w.dx);
      return;
    }
    if (k === 'split') {
      // camion coupé en deux : l'arrière se cabre et retombe, l'avant glisse ou roule sur lui-même
      const f = clamp(a, 0.75, 1.5),
        u = Math.sin(w.yaw),
        v = Math.cos(w.yaw),
        zc = (s.front.z0 + s.tail.z1) / 2;
      a3.set(0, 0.9, zc).applyMatrix4(w.root);
      const { x, y, z } = a3;
      w.hole = [R(-0.3, 0.3), 1.2, zc, 1.25];
      this.boom(x, y, z, 0.95 + 0.3 * f, false, 'fuel');
      F.light && F.light(x, y + 0.7, z, 30, [1, 0.55, 0.2], 8, 0.5);
      const o = this.tear(w, s.rear, w.dx * f - u * R(0.8, 1.7), R(2, 3.1) * f, w.dz * f - v * R(0.8, 1.7), 0);
      if (o) {
        o.half = true;
        o.fire = R(3, 5);
        const c = R(2.4, 4.4) * f * (Math.random() < 0.7 ? 1 : -1);
        o.w.set(v * c + R(-1, 1), R(-1.6, 1.6), -u * c + R(-1, 1));
        this.obstacle(w, o, s.tail, true);
      }
      w.split = true;
      const b = s.front,
        q = w.ob[0];
      q.light = true;
      q.hl = ((b.z1 - b.z0) / 2) * s.scale;
      q.cz = ((b.z0 + b.z1) / 2) * s.scale;
      if (Math.random() < 0.65)
        this.tumble(
          w,
          w.dx * 0.8 * f + u * R(0.6, 1.4),
          R(1.3, 2.2) * f,
          w.dz * 0.8 * f + v * R(0.6, 1.4),
          R(2.4, 4.6) * f,
          w.dz + v * 0.5,
          -w.dx - u * 0.5
        );
      else w.v = Math.max(w.v, 0.7);
      w.crumple = 0.05;
      w.soot = 0.7;
      this.burst(w, x, y, z, 12, 1.15, w.dx * 0.5, w.dz * 0.5);
      this.sparks(x, y, z, 20, 3.4, 0.06);
      this.sound(x, z, 'explosion2', 0.8);
      return;
    }
    if (k === 'rip') {
      // explosion interne : la caisse s'ouvre
      w.hole = this.gash(w, E.r < 0.4 ? 0.8 : 1.15);
      w.melt = 0.45;
      a3.set(w.hole[0], w.hole[1], w.hole[2]).applyMatrix4(w.body ? w.body.m : w.root);
      const { x, y, z } = a3,
        d = Math.sign(w.hole[0]),
        u = Math.cos(w.yaw) * d,
        v = -Math.sin(w.yaw) * d;
      this.boom(x, y - 0.05, z, 0.7 + E.r * 0.6, false, 'he', true);
      this.burst(w, x, y, z, 10, 1.05, u * 0.8, v * 0.8, [D_PLATE, D_PANEL, D_CHUNK]);
      this.sparks(x, y, z, 24, 3.4, 0.06);
      for (let i = many(12 * F.k); i > 0; i--) this.flame(x, y, z, R(0.25, 0.5), 0.6, u * R(0.8, 2.6), R(0.2, 1.1), v * R(0.8, 2.6));
      w.jet = Math.max(w.jet, 1);
      w.crumple = Math.max(w.crumple, 0.06);
      w.rv += d * 1.2;
      w.hv += 1.6;
      w.sagr = R(-0.08, 0.08);
      w.soot = Math.max(w.soot, 0.8);
      if (w.body) w.body.v.y += 0.7;
      this.sound(x, z, 'explosion2', 0.7);
      this.gust(x, z, 1.1, 1.1, 'rip');
      return;
    }
    if (k === 'part' && a < 0) k = 'blast'; // modèle de remplacement : pièce absente
    if (k === 'gun' || k === 'toss' || k === 'part' || k === 'final') {
      const p = k === 'part' ? a : s.tur;
      a3.copy(s.hatch).applyMatrix4(w.body ? w.body.m : w.root);
      const { x, y, z } = a3;
      if (k === 'gun') {
        this.tear(w, p, R(-1, 1), R(2.2, 3.4), R(-1, 1), R(5, 10));
        return;
      }
      if (k === 'part') {
        a3.setFromMatrixPosition(s.asm.parts[p].world).applyMatrix4(w.root);
        this.boom(a3.x, a3.y, a3.z, 0.9, false, 'he', true);
        this.tear(w, p, R(-1.2, 1.2), R(2.4, 3.4), R(-1.2, 1.2), R(2.5, 5));
        return;
      }
      // la tourelle monte de cinq à quinze mètres selon la charge, tourne sur elle-même et retombe
      const f = k === 'final' ? 1.15 : a || 1;
      if (k === 'final' && F.mushroom) F.mushroom(x, z, 1.7);
      else this.boom(x, y - 0.05, z, k === 'final' ? 2.2 : (0.85 + E.r * 0.6) * f, false, k === 'final' ? undefined : 'fuel');
      F.light && F.light(x, y + 0.9, z, k === 'final' ? 60 : 26, [1, 0.55, 0.2], k === 'final' ? 14 : 7, 0.55);
      const T = this.tear(w, p, R(-1, 1) * f, R(3.5, 4.9) * f, R(-1, 1) * f, k === 'final' ? R(2.5, 4) : R(3.5, 7.5));
      if (T) T.fire = R(2.6, 4.2); // elle brûle encore en retombant : l'arc se voit de loin
      // la soute souffle le train de roulement : galets en flammes
      if (s.belts.length) {
        this.wheel(w, f > 1.3 ? 4 : 1 + ((Math.random() * 2) | 0), true);
        w.lost = Math.max(w.lost, f > 1.3 ? 0.3 : 0.12);
      }
      this.burst(w, x, y, z, k === 'final' ? 22 : 7, k === 'final' ? 1.5 : 1.05);
      this.sparks(x, y, z, k === 'final' ? 40 : 22, 3.6, 0.07);
      w.jet = Math.max(w.jet, k === 'final' ? 2.6 : R(1.4, 2.6));
      // l'anneau de tourelle reste béant sur l'incendie
      if (!w.hole && !w.over[s.rear]) w.hole = [s.hatch.x, s.hatch.y, s.hatch.z, 0.85];
      this.gust(x, z, 1.3, 1.5, 'toss');
      w.crumple = Math.max(w.crumple, k === 'final' ? 0.09 : 0.05);
      w.pv += R(-1, 1);
      w.hv -= 1.4;
      w.sagr = R(-0.07, 0.07);
      w.sag = R(-0.05, 0.05);
      w.soot = Math.max(w.soot, 0.8);
      w.heat = 1;
      this.sound(x, z, k === 'final' ? 'explosion_big' : 'explosion2', 0.8);
      if (k === 'final') this.onCrash && this.onCrash(w);
      return;
    }
    if (k === 'fail') {
      // boss aérien : perte de portance
      w.sink = 1.6;
      return;
    }
    if (k === 'roll') {
      const d = w.yv > 0 ? -1 : 1; // tonneau vers l'extérieur du virage
      a3.set(Math.cos(w.yaw) * d, 0, -Math.sin(w.yaw) * d);
      const ax = -Math.sin(w.yaw) * d,
        az = -Math.cos(w.yaw) * d;
      this.tumble(w, w.e.dx * w.v * 1.1 + a3.x * 0.5, R(1, 1.6), w.e.dz * w.v * 1.1 + a3.z * 0.5, R(4, 6), ax, az);
      return;
    }
    if (k === 'fuel') {
      // réservoir : boule de feu orange, la caisse sursaute
      pt(0.5, 0.6, R(0.15, 0.6));
      const { x, y, z } = a3;
      if (w.t > 0.5) {
        this.boom(x, y, z, 0.55 + E.r * 0.7, false, 'fuel');
        this.sound(x, z, 'explosion1', 0.7);
        w.hv += 2.4;
        w.pv += R(-1.4, 1.4);
        w.rv += R(-1.4, 1.4);
        this.burst(w, x, y, z, 6, 0.9);
        this.wheel(w, 1);
        w.lost = Math.max(w.lost, 0.25);
        if (w.body) w.body.v.y += 0.8;
      }
      for (let i = many(9 * F.k); i > 0; i--)
        this.flame(x + R(-0.2, 0.2), y, z + R(-0.2, 0.2), R(0.25, 0.5), 0.7, R(-0.5, 0.5), R(0.6, 1.6), R(-0.5, 0.5));
      w.crumple = Math.max(w.crumple, 0.045);
      w.soot = Math.max(w.soot, 0.75);
      w.sagr = R(-0.08, 0.08);
      w.sag = R(-0.05, 0.08);
      return;
    }
    // munitions qui cuisent : détonations secondaires
    pt(R(0.15, 0.85), R(0.5, 1), R(0.1, 0.9));
    const { x, y, z } = a3,
      air = w.mode === 'air',
      f = (k === 'blast' ? 0.75 : 0.42) + E.r * (w.big ? 0.75 : 0.35);
    this.boom(x, y, z, f, air || y - this.h(x, z) > 0.8, k === 'blast' ? undefined : 'he', k !== 'blast');
    this.sparks(x, y, z, k === 'blast' ? 22 : 12, 3.2, 0.055);
    if (k === 'blast' || w.big) this.burst(w, x, y, z, w.big ? 6 : 5, w.big ? 1.15 : 0.9);
    if (k === 'blast') {
      w.crumple = Math.max(w.crumple, 0.045);
      w.jet = Math.max(w.jet, 0.8);
      w.sagr = R(-0.07, 0.07);
      w.sag = R(-0.05, 0.05);
    }
    w.hv += R(0.4, 1.2);
    w.pv += R(-0.5, 0.5);
    w.rv += R(-0.6, 0.6);
    w.soot = Math.max(w.soot, 0.6);
    this.sound(x, z, w.big ? 'explosion2' : 'explosion1', k === 'blast' ? 0.8 : 0.5);
  }
  /** remplit la pose commune d'après l'état de l'épave */
  fill(w) {
    const D = this.D,
      V = w.V;
    D.ty0 = V.ty[0];
    D.ty1 = V.ty[1];
    D.ty2 = V.ty[2];
    D.spin = w.spin;
    D.rpm = w.rpm;
    D.dish = V.dish || 0;
    D.rec = D.rec2 = 0;
    D.lift = w.e.type === 'boss_launcher' ? Math.max(1e-4, (V.lift || 0) * 0.85) : 0;
    D.dist = V.dist;
    D.steer = V.steer;
    const g = w.mode === 'slide';
    D.pitch = g ? w.p : 0;
    D.roll = g ? w.r : 0;
    D.heave = g ? w.h : 0;
    D.soot = w.soot;
    D.heat = w.heat;
    D.seed = w.e.seed;
    D.lost = w.lost;
    D.crumple = w.crumple;
    D.crew = w.crew;
    D.side = w.trk;
    D.hole = w.hole || NOHOLE;
    // métal en fusion au bord du trou ; bien plus tard, la rouille gagne la carcasse froide
    D.melt = w.melt > 0 ? w.melt : -clamp((w.t - 25) / 40, 0, 1);
    D.r = D.g = D.b = 1;
    D.dead = true;
    D.off = false;
    D.droop = V.droop = Math.min(0.15, (V.droop || 0) + 0.004); // plus personne aux commandes
    D.over = w.over;
    D.hide = w.hide;
  }
  crash(w) {
    const { E, x, z, s } = w,
      g = this.h(x, z, w.y),
      wet = this.wet(x, z),
      small = E.r < 0.3,
      F = this.fx;
    if (small) {
      this.boom(x, g, z, 0.36);
      this.burst(w, x, g + 0.05, z, 3, 0.6, 0, 0, [D_BEAM, D_CHUNK]);
      this.sound(x, z, 'explosion1', 0.4);
      w.end = true;
      return;
    }
    this.boom(x, g, z, 0.55 + E.r * (w.big ? 2 : 1.35), false, wet ? 'he' : 'fuel');
    F.light && F.light(x, g + 0.9, z, w.big ? 50 : 26, [1, 0.55, 0.2], w.big ? 12 : 8, 0.5);
    this.blades(w);
    s.asm.parts.forEach((p, k) => {
      if ((p.kind === T_PROP || p.kind === T_TAIL) && !w.over[k]) w.hide |= 1 << k;
      if (p.kind === T_TUR) this.tear(w, k, R(-1.5, 1.5), R(1.5, 2.6), R(-1.5, 1.5), R(4, 8));
    });
    this.burst(w, x, g + 0.15, z, w.big ? 26 : 15, w.big ? 1.45 : 1.2, clamp(w.vx, -1, 1), clamp(w.vz, -1, 1));
    this.sparks(x, g + 0.1, z, 24, 3.4, 0.06);
    if (wet)
      for (let i = 0; i < 12; i++) this.smoke(x, g + 0.4, z, R(-0.8, 0.8), R(1.4, 2.8), R(-0.8, 0.8), 0.15, 0.7, 1.1, [0.78, 0.85, 0.88], 0.6, 1.4);
    else {
      // l'appareil laboure le sol : langue de feu dans le sens de la chute, anneau de poussière
      const v = Math.hypot(w.vx, w.vz) || 1;
      for (let i = many(16 * F.k); i > 0; i--) {
        const d = R(0.2, 1.7) * (0.6 + E.r);
        this.flame(
          x + (w.vx / v) * d + R(-0.25, 0.25),
          g + 0.02,
          z + (w.vz / v) * d + R(-0.25, 0.25),
          R(0.25, 0.5),
          R(0.9, 1.6),
          w.vx * 0.5,
          0.35,
          w.vz * 0.5
        );
      }
      this.puffs(x, g + 0.05, z, 0.9 + E.r, many(18 * F.k));
    }
    // fauche ce qui se trouve dessous
    const r = s.hl * 0.9 + (w.big ? 0.9 : 0.45);
    this.onCrush && this.onCrush(x, z, r * 0.7, w.vx, w.vz);
    this.gust(x, z, r * 1.5, w.big ? 2.6 : 1.8, 'crash');
    w.crumple = 0.07;
    w.soot = 0.85;
    w.heat = 1;
    w.jet = w.big ? 1.6 : 0.6;
    w.hole = this.gash(w, w.big ? 1.6 : 1);
    if (w.body && !w.ob.length) this.obstacle(w, w.body, s.hull, false);
    w.t = 0;
    w.q = w.big
      ? [
          [0.35, 'blast'],
          [0.8, 'blast'],
          [1.4, 'det'],
          [2.4, 'blast'],
          [4, 'det'],
          [7, 'det']
        ]
      : [
          [R(0.7, 1.4), 'blast'],
          [R(2, 3.4), 'det'],
          [R(4, 7), 'det']
        ];
    this.onCrash && this.onCrash(w);
  }

  // ------------------------------------------------ épaves sur la route
  /** obstacle au sol : o = corps rigide (caisse retournée, moitié de camion, tourelle) ou null pour la caisse posée sur ses roues */
  obstacle(w, o, b, light) {
    const k = w.s.scale,
      q = {
        w,
        o,
        x: 0,
        z: 0,
        yaw: 0,
        hl: Math.max(0.12, ((b.z1 - b.z0) / 2) * k * 0.94),
        hw: Math.max(0.1, ((b.x1 - b.x0) / 2) * k * 0.94),
        h: (b.y1 - b.y0) * k,
        cz: ((b.z0 + b.z1) / 2) * k,
        light, // écrasable par un char
        mass: w.s.belts.length && b === w.s.hull ? 2 : 1,
        flat: 0,
        vx: 0,
        vz: 0,
        vr: 0,
        snd: 0
      };
    w.ob.push(q);
    return q;
  }
  /**
   * Les véhicules contournent ce qu'ils peuvent, poussent le reste vers le bas-côté, et les chars passent sur les épaves légères, qui s'écrasent sous eux.
   * Rien ne change dans les règles du jeu : seuls bougent l'écart latéral affiché, l'assiette du char et l'épave.
   */
  contacts(dt) {
    const O = this.obs;
    let n = 0;
    for (const w of this.wrecks) {
      if (w.mode === 'air') continue;
      for (const o of w.ob) {
        const r = o.o;
        if (r) {
          if (!r.rest && r.still < 0.05) continue; // encore en vol
          a3.set(0, 0, 1).applyQuaternion(r.q);
          if (Math.abs(a3.y) > 0.8) a3.set(1, 0, 0).applyQuaternion(r.q);
          o.x = r.p.x;
          o.z = r.p.z;
          o.yaw = Math.atan2(a3.x, a3.z);
        } else {
          if (w.body) continue; // la caisse est devenue un corps rigide
          o.x = w.x + Math.sin(w.yaw) * o.cz;
          o.z = w.z + Math.cos(w.yaw) * o.cz;
          o.yaw = w.yaw;
        }
        o.hit = false;
        O[n++] = o;
      }
    }
    O.length = n;
    for (const e of this.live) {
      const V = e.vh,
        s = this.sets[e.type],
        dx = Math.sin(e.ryaw),
        dz = Math.cos(e.ryaw),
        heavy = s.belts.length > 0 && e.E.cls !== 'light';
      let side = 0,
        up = 0,
        tilt = 0;
      for (const o of O) {
        const rx = o.x - e.rx,
          rz = o.z - e.rz,
          R0 = s.hl + o.hl + 1.6;
        if (rx * rx + rz * rz > R0 * R0) continue;
        const f = rx * dx + rz * dz,
          l = rz * dx - rx * dz,
          a = o.yaw - e.ryaw,
          c = Math.abs(Math.cos(a)),
          q = Math.abs(Math.sin(a)),
          ow = o.hw * c + o.hl * q,
          ol = o.hl * c + o.hw * q,
          room = s.hw + ow + 0.05 - Math.abs(l),
          gap = Math.abs(f) - s.hl - ol;
        if (room <= 0) continue;
        if (heavy && o.light && room > 0.16) {
          if (gap < 0) {
            // la chenille monte dessus : l'épave s'écrase, le char se cabre puis bascule
            const u = Math.abs(f) / (s.hl + ol),
              h = Math.min(0.3, o.h) * 0.62,
              k = clamp((1 - u) * 2.6, 0, 1);
            if (k > o.flat + 0.02) {
              if (Math.random() < dt * 20) this.sparks(o.x, e.ry + 0.12, o.z, 3, 1.3, 0.035);
              if (o.snd <= 0) {
                this.sound(o.x, o.z, 'impact_metal', 0.7);
                o.snd = 0.5;
                this.puffs(o.x, e.ry + 0.05, o.z, 0.5, 3);
              }
              o.flat = k;
              o.set = true;
            }
            const v = h * k * (0.35 + 0.65 * Math.min(1, room / (2 * Math.min(ow, s.hw))));
            if (v > up) {
              up = v;
              tilt = (-1.35 * v * f) / (s.hl * s.hl + 0.1);
            }
          }
          continue;
        }
        if (f > -ol * 0.6 && gap < 0.9 + V.v) {
          const m = -(Math.abs(l) > 0.03 ? Math.sign(l) : -(Math.sign(e.lat) || 1)) * Math.min(Math.max(0.2, 0.72 - s.hw), room + 0.03);
          if (Math.abs(m) > Math.abs(side)) side = m;
        }
        if (gap < 0 && V.v > 0.03) {
          const big = o.w.big ? 0.3 : !heavy && o.mass > 1 ? 0.25 : 1,
            sg = Math.sign(l) || 1,
            front = f > 0 && -gap < room * 1.4,
            va = front ? V.v * 1.05 * big : 0,
            vl = sg * (0.28 + Math.min(0.8, room * 1.6)) * big;
          o.vx += (dx * va - dz * vl - o.vx) * Math.min(1, dt * 9);
          o.vz += (dz * va + dx * vl - o.vz) * Math.min(1, dt * 9);
          // prise de face elle pivote, prise de flanc elle s'aligne sur la route
          o.vr += ((front ? -clamp(l * 3, -1, 1) * 0.7 * c * c : -Math.sin(a * 2) * 1.5) * big - o.vr) * Math.min(1, dt * 6);
          o.hit = true;
          if (o.snd <= 0) {
            o.snd = R(0.5, 0.9);
            this.sound(o.x, o.z, 'impact_metal', 0.45);
            V.pv += 0.35;
            V.rv += R(-0.3, 0.3);
          }
          if (Math.random() < dt * 16 * this.fx.k) {
            const m = clamp(l, -s.hw, s.hw),
              p = clamp(f, -s.hl, s.hl);
            this.sparks(e.rx + dx * p - dz * m, e.ry + R(0.08, 0.2), e.rz + dz * p + dx * m, 2, 1.3, 0.035);
          }
        }
      }
      V.sideT = side;
      const k = Math.min(1, dt * 9);
      V.up += (up - V.up) * k;
      V.tilt += (tilt - V.tilt) * k;
    }
    for (const o of O) {
      o.snd -= dt;
      if (!o.hit) {
        const k = Math.exp(-dt * 7);
        o.vx *= k;
        o.vz *= k;
        o.vr *= k;
      }
      const v = Math.hypot(o.vx, o.vz);
      if (v < 0.02 && Math.abs(o.vr) < 0.02) {
        if (o.set && o.o) {
          o.o.write();
          this.press(o.o.m, this.h(o.x, o.z), o.flat);
        }
        o.set = false;
        continue;
      }
      let x = o.vx * dt,
        z = o.vz * dt;
      if (this.blocked(o, o.x + x, o.z + z, x, z)) x = z = o.vx = o.vz = 0;
      const a = o.vr * dt;
      if (o.o) {
        const r = o.o,
          y = this.h(r.p.x, r.p.z);
        r.p.x += x;
        r.p.z += z;
        r.p.y += this.h(r.p.x, r.p.z) - y;
        r.q.premultiply(q4.setFromAxisAngle(b3.set(0, 1, 0), a)).normalize();
        r.write();
        this.press(r.m, this.h(r.p.x, r.p.z), o.flat);
      } else {
        o.w.x += x;
        o.w.z += z;
        o.w.yaw += a;
      }
      if (Math.random() < dt * 9 * this.fx.k) this.puffs(o.x, this.h(o.x, o.z) + 0.04, o.z, 0.28, 1);
      // la tôle racle le sol
      if (v > 0.1 && (o.tx === undefined || Math.hypot(o.x - o.tx, o.z - o.tz) > 0.2)) {
        if (this.deck(o.x, o.z) === null) this.trails.add(o, o.x, o.z, Math.sin(o.yaw), Math.cos(o.yaw), o.hw * 0.8, 0.45, 1, 0.3, 0.4, this.t);
      }
    }
  }
  /** aplatit une épave au ras du sol */
  press(m, gy, f) {
    if (!f) return;
    const k = 1 - 0.6 * f,
      a = m.elements;
    a[1] *= k;
    a[5] *= k;
    a[9] *= k;
    a[13] = gy + (a[13] - gy) * k;
  }
  /** une épave poussée ne sort pas des bas-côtés et n'entre pas dans une tour */
  blocked(o, x, z, dx, dz) {
    const w = this.world,
      e = o.w.e;
    if (!w) return false;
    for (const t of w.towers) {
      const a = x - t.x,
        b = z - t.z,
        r = 0.42 + o.hw;
      if (a * a + b * b < r * r && a * dx + b * dz < 0) return true;
    }
    const P = w.map.paths[e.path],
      q = P.at(o.s ?? (o.s = e.s), 0, OA),
      ax = x - q.x,
      az = z - q.z,
      l = az * q.dx - ax * q.dz;
    o.s = clamp(o.s + ax * q.dx + az * q.dz, 0, P.length);
    return Math.abs(l) > 1.02 && l * (dz * q.dx - dx * q.dz) > 0;
  }

  // ------------------------------------------------ boucle des épaves
  step(dt) {
    this.t += dt;
    const F = this.fx,
      t = this.t,
      B = this.wrecks.length;
    this.shots = Math.min(20, this.shots + dt * 60 * F.k);
    if (dt > 0) {
      // impacts des tirs ennemis sur les tours
      let n = 0;
      for (const i of this.q) {
        i.t -= dt;
        if (i.t > 0) this.q[n++] = i;
        else {
          F.hit(i.x, i.y, i.z, true);
          if (i.c) {
            this.sparks(i.x, i.y, i.z, 9, 2.2, 0.05);
            for (let j = many(4 * F.k); j > 0; j--) this.smoke(i.x, i.y, i.z, R(-0.5, 0.5), R(0.2, 0.7), R(-0.5, 0.5), 0.1, 0.42, 0.9, 0.3, 0.55);
            F.glow.add({ x: i.x, y: i.y, z: i.z, s0: 0.55, s1: 0.3, life: 0.1, r: 3.4, g: 1.9, b: 0.8, fout: 0.8 });
          }
        }
      }
      this.q.length = n;
      n = 0;
      for (const p of this.bits) {
        if (!(p.t < p.life)) continue;
        this.bits[n++] = p;
        if (Math.random() < dt * 24 * F.k) this.smoke(p.x, p.y, p.z, 0, 0.05, 0, 0.04, 0.17, 1, 0.85, 0.5);
      }
      this.bits.length = n;
      this.contacts(dt);
    }
    let gone = false;
    for (const w of this.wrecks) {
      if (!w.end) this.wreck(w, dt, B);
      if (w.end) gone = true;
    }
    if (gone) this.wrecks = this.wrecks.filter(w => !w.end);
    this.shards.step(dt, this);
    const c = F.dustC,
      q = F.soil;
    this.pale = q && q[0] * 0.3 + q[1] * 0.59 + q[2] * 0.11 > 0.42 ? clamp((q[0] - q[2]) * 2.2, 0, 1) : 0;
    if (c) {
      this.trails.m.uniforms.col.value.set(c[0] * 0.075, c[1] * 0.066, c[2] * 0.06);
      if (this.ruts) this.ruts.m.uniforms.col.value.set(c[0] * 0.1, c[1] * 0.088, c[2] * 0.08);
    }
    const red = this.units ? this.units.gore !== false : true;
    if (this.red !== red) {
      this.red = red;
      if (!this.red) this.ruts && this.ruts.clean();
      this.trails.m.uniforms.blood.value = this.red ? 1 : 0;
    }
    if (this.ruts) this.ruts.m.uniforms.blood.value = red ? 1 : 0;
    this.trails.update(t, dt);
    if (this.ruts) this.ruts.update(dt);
    if (this.sm) this.sm.update(dt);
  }
  wreck(w, dt, B) {
    const F = this.fx,
      { E, s, e } = w,
      V = w.V,
      k = s.scale;
    w.t += dt;
    while (w.q.length && w.q[0][0] <= w.t) {
      const q = w.q.shift();
      this.stage(w, q[1], q[2]);
      if (w.end) return;
    }
    let gy = this.h(w.x, w.z, w.mode === 'slide' ? undefined : w.y);
    if (w.mode === 'air') {
      if (w.gy !== undefined && gy - w.gy > 0.2 && gy - w.y > 0.1) {
        // l'appareil heurte la falaise et tombe à son pied
        w.x = w.bx;
        w.z = w.bz;
        w.vx *= -0.3;
        w.vz *= -0.3;
        gy = w.gy;
      }
      w.gy = gy;
      w.bx = w.x;
      w.bz = w.z;
    }
    const sink = Math.max(0, w.t - w.T) * 0.42;
    let seen = this.seen(w.x, w.y, w.z, s.hl + (w.free.length ? 1.4 : 0.4));
    if (w.mode === 'air') {
      // --- chute : vrille d'hélicoptère, piqué, ou agonie d'un boss volant
      const d = E.boss ? w.sink : 1;
      w.yv += (w.spinT - w.yv) * Math.min(1, dt * (E.boss ? 0.7 : 1.7));
      w.yaw += w.yv * dt;
      w.vy = Math.max(w.vy - w.down * d * dt * 1.5, -3.2);
      w.y += w.vy * dt;
      const f = Math.exp(-dt * 0.35);
      w.vx *= f;
      w.vz *= f;
      w.x += w.vx * dt;
      w.z += w.vz * dt;
      w.pitch += ((E.boss ? 0.16 : 0.28) + Math.sin(w.t * 5) * 0.12 - w.pitch) * Math.min(1, dt * 2);
      w.roll += (Math.sin(w.t * 3.7) * 0.3 + Math.sign(w.spinT) * (E.boss ? 0.24 : 0.2) - w.roll) * Math.min(1, dt * 2.4);
      w.rpm = Math.max(0.35, w.rpm - dt * 0.35);
      w.spin += dt * 21 * w.rpm;
      w.soot = Math.min(0.72, w.soot + dt * 0.3);
      this.rootFor(e.type, w.x, w.y, w.z, w.yaw, w.pitch, w.roll, w.root);
      a3.set(0, s.hull.y1 * 0.7, s.hull.z0 * 0.72).applyMatrix4(w.root);
      const r = 0.4 + E.r;
      for (let i = many(dt * (E.boss ? 60 : 44) * F.k); i > 0; i--)
        this.smoke(a3.x, a3.y, a3.z, R(-0.12, 0.12), R(0.1, 0.4), R(-0.12, 0.12), 0.12 * r, 0.62 * r, 1.7, 0.09, 0.66);
      for (let i = many(dt * 30 * F.k); i > 0; i--) this.flame(a3.x, a3.y - 0.05, a3.z, 0.16 + E.r * 0.3, 0.4, 0, 0.3, 0);
      if (w.y + s.hull.y0 * k <= gy + 0.05) {
        // touche le sol : devient un corps rigide avec sa vitesse et sa vrille
        w.y = gy + 0.05 - s.hull.y0 * k;
        this.tumble(w, w.vx * 0.8, 0.5, w.vz * 0.8, 0);
        w.body.w.set(R(-1, 1), w.yv * 0.45, R(-1, 1));
        this.crash(w);
        w.air2 = false;
        if (w.end) return;
      }
    } else if (w.mode === 'rigid') {
      const o = w.body;
      o.hits = 0;
      if (dt > 0 && !w.big && !w.air2) this.drown(o, dt);
      if (o.sunk) {
        w.T = Math.min(w.T, w.t); // la carcasse coule et le feu s'éteint
        w.jet = 0;
      } else {
        o.step(dt, this.h);
        if (!w.air2) this.shun(o, clamp(s.hw + 0.08, 0.15, 0.6), dt);
      }
      if (w.ob[0] && w.ob[0].flat && !o.rest) this.press(o.m, gy, w.ob[0].flat);
      w.x = o.p.x;
      w.z = o.p.z;
      w.y = o.p.y;
      if (o.hits > 1.1 && (E.r > 0.3 || E.fly)) {
        if (w.air2) {
          w.air2 = false;
          this.crash(w);
        } else if (w.air2 === undefined && E.fly && E.r < 0.3) this.crash(w);
        else {
          this.puffs(w.x, gy + 0.05, w.z, 0.6, many(9 * F.k));
          this.sparks(w.x, gy + 0.08, w.z, 9, 1.9, 0.04);
          this.onCrush && this.onCrush(w.x, w.z, s.hw * 0.9, o.v.x, o.v.z);
          if (o.hits > 1.8) {
            this.sound(w.x, w.z, 'impact_metal', 0.6);
            if (!w.big) this.burst(w, w.x, gy + 0.1, w.z, 2, 0.5);
          }
          w.crumple = Math.max(w.crumple, 0.055);
        }
        if (w.end) return;
      }
      V.dist += V.v * 4 * dt * Math.exp(-w.t); // roues dans le vide
      w.root.copy(o.m);
      if (sink > 0) w.root.elements[13] -= sink;
      if (E.fly && !o.rest && w.t < 4) {
        const r = 0.35 + E.r;
        if (Math.random() < dt * 40 * F.k) this.smoke(w.x, w.y, w.z, 0, 0.3, 0, 0.12 * r, 0.6 * r, 1.4, 0.09, 0.62);
        // la flamme accompagne la pièce, la fumée reste derrière
        if (Math.random() < dt * 24 * F.k) this.flame(w.x, w.y - 0.04, w.z, 0.12 + E.r * 0.26, 0.3, o.v.x * 0.8, 0.2 + o.v.y * 0.8, o.v.z * 0.8);
      }
    } else {
      // --- au sol : court sur son erre, dévie vers le bas-côté, s'affaisse
      if (dt > 0) {
        w.v *= Math.exp(-dt * (w.lost || w.trk || w.jet > 0 ? 2.6 : 1.9));
        if (w.v < 0.03) w.v = 0;
        const n = Math.min(1, w.v * 2);
        w.yaw += w.yv * n * dt;
        if (w.off === undefined) w.off = e.lat * w.side;
        const room = w.v > 0.05 && w.off < 0.34 ? 0.42 : 0,
          ax = -e.dz * w.side,
          az = e.dx * w.side;
        w.off += room * dt;
        w.x += (Math.sin(w.yaw) * w.v + ax * room) * dt;
        w.z += (Math.cos(w.yaw) * w.v + az * room) * dt;
        V.dist += (w.v * dt) / k;
        const q = 7.5,
          z = 2 * 0.3 * q,
          m = Math.ceil(dt / 0.025),
          d = dt / m;
        for (let i = 0; i < m; i++) {
          w.pv += (-q * q * (w.p - w.sag) - z * w.pv) * d;
          w.rv += (-q * q * (w.r - w.sagr) - z * w.rv) * d;
          w.hv += (-q * q * 1.6 * (w.h + (w.t > 0.4 ? (s.belts.length ? 0.06 : 0.17) : 0)) - z * 1.4 * w.hv) * d;
          w.p = clamp(w.p + w.pv * d, -0.24, 0.24);
          w.r = clamp(w.r + w.rv * d, -0.24, 0.24);
          w.h = clamp(w.h + w.hv * d, -0.2, 0.4);
        }
        if (w.v > 0.15 && Math.random() < dt * 20 * F.k) {
          this.puffs(w.x, gy + 0.05, w.z, 0.3, 1);
          if (w.lost || w.trk) this.sparks(w.x - Math.sin(w.yaw) * s.aft, gy + 0.04, w.z - Math.cos(w.yaw) * s.aft, 3, 1.4, 0.035);
        }
        // l'engin désemparé laisse ses dernières traces
        if (w.v > 0.05 && s.tread && this.deck(w.x, w.z) === null)
          if (w.tx === undefined || Math.hypot(w.x - w.tx, w.z - w.tz) > 0.2) {
            const T = s.tread;
            this.trails.add(
              w,
              w.x,
              w.z,
              Math.sin(w.yaw),
              Math.cos(w.yaw),
              (T.x + T.w / 2) * k,
              clamp((T.x - T.w / 2) / (T.x + T.w / 2), 0, 0.95),
              T.k,
              0.3 * k,
              0.7,
              this.t
            );
          }
      }
      w.y = this.h(w.x, w.z);
      this.rootFor(e.type, w.x, w.y - sink, w.z, w.yaw, V.sp, V.sr, w.root);
      if (w.ob[0] && w.ob[0].flat) this.press(w.root, w.y - sink, w.ob[0].flat);
    }
    // --- pièces arrachées
    for (const o of w.free) {
      if (sink > 0) {
        o.write();
        o.m.elements[13] -= sink;
        continue;
      }
      if (o.gone) continue;
      if (dt > 0 && this.drown(o, dt)) {
        o.gone = true;
        w.hide |= 1 << o.part;
        delete w.over[o.part];
        continue;
      }
      if (o.sunk) continue;
      o.hits = 0;
      o.step(dt, this.h);
      this.shun(o, o.rad, dt);
      if (o.hits > 1.2) {
        const g = this.h(o.p.x, o.p.z, o.p.y);
        this.puffs(o.p.x, g + 0.05, o.p.z, 0.5, many(8 * F.k));
        this.sparks(o.p.x, g + 0.05, o.p.z, 8, 1.8, 0.04);
        this.sound(o.p.x, o.p.z, 'impact_metal', 0.6);
        this.onCrush && this.onCrush(o.p.x, o.p.z, 0.32, o.v.x, o.v.z);
      }
      if (o.fire > 0 && dt > 0) {
        o.fire -= dt;
        if (Math.random() < dt * 24 * F.k)
          this.flame(
            o.p.x,
            o.p.y - 0.04,
            o.p.z,
            (0.13 + E.r * 0.13) * (0.5 + 0.5 * Math.min(1, o.fire)),
            0.28,
            o.v.x * 0.8,
            0.2 + o.v.y * 0.8,
            o.v.z * 0.8
          );
        if (Math.random() < dt * 34 * F.k) this.smoke(o.p.x, o.p.y, o.p.z, 0, 0.2, 0, 0.08, 0.4, 1.4, 0.09, 0.6);
      }
    }
    // --- incendie : franc une vingtaine de secondes, puis il couve ; la fumée monte encore plus d'une minute
    const u = 0.55 + 0.45 * F.k,
      hot = clamp(1 - (w.t - 18 * u) / (22 * u), 0, 1),
      reek = clamp(1 - (w.t - 45 * u) / (45 * u), 0, 1);
    if (dt > 0) {
      if (w.mode !== 'air') w.soot = Math.min(0.97, w.soot + dt * 0.5);
      w.melt = Math.max(0, w.melt - dt * 0.17);
      w.heat = clamp(1.25 - w.t / (38 * u), 0, 1) * (0.8 + 0.2 * Math.sin(this.t * 6 + e.seed * 9));
      if (seen && w.mode !== 'air' && !(E.fly && E.r < 0.3)) this.burn(w, dt, hot, reek, B, gy);
    }
    if (sink > (s.hull.y1 - s.hull.y0) * k + 0.25) {
      w.end = true;
      return;
    }
    if (!seen) return;
    this.fill(w);
    s.draw(w.root, this.D);
  }
  /** jets par les trappes, foyers, pneus en feu, colonne de fumée ; hot : force du feu, reek : force de la fumée */
  burn(w, dt, hot, reek, B, gy) {
    const F = this.fx,
      { E, s } = w,
      m = w.root,
      r = 0.42 + E.r;
    if (w.jet > 0) {
      w.jet -= dt;
      a3.copy(w.hatch).applyMatrix4(m);
      b3.set(m.elements[4], m.elements[5], m.elements[6]).normalize();
      const u = Math.max(0.2, b3.y),
        p = 0.75 + 0.25 * Math.sin(w.t * 31) + 0.2 * Math.sin(w.t * 5.3);
      for (let i = many(dt * 66 * F.k); i > 0; i--) {
        const v = R(2.4, 4.4) * p * (0.7 + r * 0.4),
          f0 = Math.floor(R(0, 30));
        F.fire.add({
          x: a3.x + R(-0.05, 0.05),
          y: a3.y,
          z: a3.z + R(-0.05, 0.05),
          vx: b3.x * v + R(-0.25, 0.25),
          vy: u * v,
          vz: b3.z * v + R(-0.25, 0.25),
          drag: 2.4,
          life: R(0.3, 0.55),
          s0: 0.1 * r,
          s1: 0.42 * r,
          rot: R(-0.4, 0.4),
          f0,
          f1: f0 + 22,
          r: 3.4,
          g: 2.2,
          b: 1.3,
          a: 0.9,
          fin: 0.05,
          fout: 0.55
        });
      }
      this.sparks(a3.x, a3.y, a3.z, dt * 44, 3, 0.045);
      if (Math.random() < dt * 30) F.glow.add({ x: a3.x, y: a3.y + 0.2, z: a3.z, s0: 0.55 * r, life: 0.07, r: 1.1, g: 0.52, b: 0.2, fout: 0.8 });
    }
    if (w.t > w.T + 0.8 || reek <= 0) return;
    const crowd = 1 / (1 + Math.max(0, B - 3) / 7),
      n = w.big ? 3 : 1,
      rear = w.split && w.free.find(o => o.half),
      tyres = s.wheels.length && !s.belts.length,
      // noire et dense les premières secondes, puis grise, claire et couchée par le vent : elle raconte l'épave sans cacher la mêlée ;
      // au-delà de quatre épaves, chacune en fait moins
      old = clamp((w.t - 5) / 5, 0, 1),
      veil = (1 - 0.4 * old) * (0.7 + 0.3 * Math.min(1, 4 / B));
    // foyers : les flammes baissent peu à peu, la fumée reste
    if (hot > 0)
      for (let i = many(dt * (8 + 5 * n) * F.k * (0.45 + 0.55 * crowd) * (0.35 + 0.65 * hot)); i > 0; i--) {
        const u = Math.random();
        let k = 1,
          low = 0;
        if (w.hole && u < 0.25) a3.set(w.hole[0] * 0.8, w.hole[1], w.hole[2]);
        else if (tyres && u < 0.6) {
          // le caoutchouc brûle longtemps, d'une flamme sale au ras du sol
          const q = s.wheels[(Math.random() * s.wheels.length) | 0];
          a3.set(q.x, q.y + 0.1, q.z + R(-0.2, 0.2));
          k = 0.72;
          low = 1;
        } else {
          const f = s.fires[(Math.random() * Math.min(s.fires.length, 1 + Math.ceil(hot * 2))) | 0];
          a3.set(f.x + R(-0.3, 0.3), f.y, f.z + R(-0.4, 0.4));
        }
        a3.applyMatrix4(rear && a3.z < s.front.z0 ? rear.m : m);
        const y = Math.max(gy + 0.05, a3.y - 0.06);
        this.flame(a3.x, y, a3.z, (0.2 + E.r * 0.38) * k * (0.5 + 0.55 * hot) * R(0.7, 1.3), 0.85, R(-0.08, 0.08), R(0.3, 0.6), R(-0.08, 0.08));
        if (low && Math.random() < 0.35)
          this.smoke(a3.x, y + 0.1, a3.z, R(-0.05, 0.1), R(0.4, 0.7), R(-0.1, 0.05), 0.08, 0.5, 2.2, 0.035 + 0.1 * old, 0.6 * veil, 0.4);
      }
    // la colonne penche toujours du même côté : c'est elle qui raconte la bataille en vue d'ensemble
    for (let i = many(dt * Math.min(7.5 + 2.5 * n, 84 / B) * F.k * (0.68 + 0.32 * hot) * (0.4 + 0.6 * reek)); i > 0; i--) {
      a3.copy(s.fires[(Math.random() * 2) | 0]).applyMatrix4(rear && Math.random() < 0.5 ? rear.m : m);
      this.smoke(
        a3.x,
        Math.max(gy + 0.1, a3.y) + 0.12,
        a3.z,
        0.16 + 0.26 * old + R(-0.06, 0.12),
        R(0.65, 1.05) * (0.72 + 0.28 * hot),
        R(-0.12, 0.06),
        0.15 * r,
        R(0.8, 1.25) * r * (0.75 + 0.25 * hot),
        3.7 + 0.5 * hot - 0.6 * old,
        0.045 + 0.13 * old,
        (0.6 + 0.16 * hot) * Math.min(1, reek * 2) * veil,
        0.26
      );
    }
    if (hot > 0.2 && Math.random() < dt * 5 * F.k * crowd) {
      a3.copy(s.fires[0]).applyMatrix4(m);
      F.spark.add({
        x: a3.x,
        y: Math.max(gy, a3.y),
        z: a3.z,
        vx: R(-0.3, 0.3),
        vy: R(0.7, 1.5),
        vz: R(-0.3, 0.3),
        grav: -0.1,
        drag: 0.4,
        life: R(0.7, 1.4),
        s0: 0.028,
        s1: 0.01,
        r: 4.5,
        g: 1.7,
        b: 0.4,
        fout: 0.5
      });
    }
  }
  clear() {
    this.wrecks.length = 0;
    this.obs.length = 0;
    this.q.length = 0;
    this.bits.length = 0;
    this.live.length = 0;
    this.sky.length = 0;
    this.shards.L.length = 0;
    this.shards.step(0, this);
    this.trails.clear();
    this.map = null; // ornières refaites à la partie suivante
    if (this.sm) {
      this.sm.L.length = 0;
      this.sm.update(0);
    }
  }
  dispose() {
    this.clear();
    for (const k in this.sets) this.sets[k].dispose();
    this.discs.dispose();
    this.trails.dispose();
    if (this.ruts) this.ruts.dispose();
    this.lamps.dispose();
    this.shards.dispose();
    if (this.sm) {
      this.sm.g.dispose();
      this.sm.mesh.material.dispose();
    }
  }
}
