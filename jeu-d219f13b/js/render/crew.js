// Servants alliés des tours : deux maillages instanciés pour tous les hommes, détaillé près de la caméra et léger au-delà. Purement visuel : ils surveillent, tirent, chargent, observent,
// se baissent sous les explosions, accourent quand la pièce se construit et repartent quand elle est vendue. Jamais tués.
import * as THREE from '../../vendor/three.min.js';
import { loadModel, S } from './models.js';
import * as Anim from './soldieranim.js';
import { patchPBR } from './pbr.js';
import { TOWER } from '../data/scale.js';
import { taken, stand } from './emprise.js';

const { makeSoldierMesh, patchSoldier, CLIPS } = Anim,
  /** temps du chargement, en secondes du clip `load` : obus en main de take à leave, poussé dans la culasse à push */
  LOAD = Anim.LOAD || { take: 0.6, push: 1.45, leave: 1.8 },
  LOADT = CLIPS.load ? CLIPS.load.count / CLIPS.load.fps : 2.4,
  K = S * TOWER, // les repères sont donnés dans le modèle de la tour : même échelle qu'elle
  MAX = 72,
  M = new THREE.Matrix4(),
  N = new THREE.Matrix4(),
  Q = new THREE.Quaternion(),
  UP = new THREE.Vector3(0, 1, 0),
  p3 = new THREE.Vector3(),
  C3 = new THREE.Vector3(),
  s3 = new THREE.Vector3(),
  hL = new THREE.Vector3(),
  hR = new THREE.Vector3(),
  F2 = [0, 0],
  R = (a, b) => a + Math.random() * (b - a),
  clamp = (x, a, b) => (x < a ? a : x > b ? b : x),
  wrap = d => ((((d + Math.PI) % 6.283185) + 6.283185) % 6.283185) - Math.PI,
  sm = x => x * x * (3 - 2 * x);

/** ces poses gardent le cap donné par le modèle : l'homme tient la pièce ou un obus */
const FIXED = { gunner: 1, load: 1 };
/** clip disponible le plus proche : les poses de servants arrivent avec le lot Soldats */
const clip = n => (CLIPS[n] ? n : n === 'cover' && CLIPS.stun ? 'stun' : 'aim');
/** armes dont le départ fait rentrer la tête à toute l'équipe */
const LOUD = { cannon: 0.8, mortar: 1, rail: 0.9, mlrs: 0.8, missile: 0.55, javelin: 0.5, sniper: 0.25 };
/** places de secours tant qu'un modèle n'a pas ses repères : [pose, x, y, z, cap] sur la dalle, en mètres, derrière la pièce */
const POST = {
  sniper: [['kneel', 1.25, 0.2, -1.2, 0.5]],
  radar: [['spot', 1.35, 0.2, 1.2, 0.4]],
  mortar: [
    ['load', -1.25, 0.2, -1.05, 0.9],
    ['spot', 1.35, 0.2, -1.1, -0.2]
  ]
};
const SPARE = [
  ['kneel', -1.3, 0.2, -1.15, -0.4],
  ['spot', 1.35, 0.2, -1.1, 0.3]
];

/** tenue alliée : treillis clair multi-tons (sable, olive pâle, terre), équipement coyote, aucune marque rouge */
export function allyMat(src) {
  const m = patchPBR(
    new THREE.MeshStandardMaterial({
      map: src.map,
      normalMap: src.normalMap,
      roughnessMap: src.roughnessMap,
      metalnessMap: src.metalnessMap,
      aoMap: src.aoMap,
      roughness: 1,
      metalness: 1
    })
  );
  m.userData.u.uFillAmt.value = 2.6;
  // vu de loin, le camouflage brouille la silhouette : la tenue tend vers un sable clair uni, le gilet reste sombre
  const far = (m.userData.uLoin = { value: 0 }),
    f = m.onBeforeCompile;
  m.onBeforeCompile = sh => {
    f(sh);
    sh.uniforms.uLoin = far;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCP; uniform float uLoin;
        float cH( vec3 p ) { p = fract( p * .3183 + .13 ); p *= 17.; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
        float cN( vec3 x ) { vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3. - 2. * f );
          return mix( mix( mix( cH( i ), cH( i + vec3( 1., 0., 0. ) ), f.x ), mix( cH( i + vec3( 0., 1., 0. ) ), cH( i + vec3( 1., 1., 0. ) ), f.x ), f.y ), mix( mix( cH( i + vec3( 0., 0., 1. ) ), cH( i + vec3( 1., 0., 1. ) ), f.x ), mix( cH( i + vec3( 0., 1., 1. ) ), cH( i + vec3( 1. ) ), f.x ), f.y ), f.z ); }`
      )
      .replace(
        'float snowF = 0.;',
        `{ vec3 c = diffuseColor.rgb; float l = dot( c, vec3( .3, .59, .11 ) );
          vec3 k = mix( vec3( .47, .375, .225 ), vec3( .255, .285, .135 ), smoothstep( .42, .54, cN( vCP * vec3( 8., 6., 8. ) ) ) );
          k = mix( k, vec3( .185, .125, .072 ), smoothstep( .62, .68, cN( vCP * vec3( 14., 8., 14. ) + 7. ) ) );
          k = mix( k, vec3( .48, .41, .275 ), smoothstep( .70, .75, cN( vCP * vec3( 22., 8., 22. ) + 3. ) ) );
          k *= clamp( pow( l * 13., .55 ), .4, 1.2 );
          k = mix( k, vec3( .50, .41, .24 ) * clamp( pow( l * 13., .4 ), .65, 1.1 ), uLoin * .85 );
          // équipement : coyote ; les brassards rouges de l'ennemi disparaissent, la peau reste
          float red = smoothstep( 2.6, 4., c.r / max( c.g, 1e-3 ) ), dark = 1. - smoothstep( .10, .22, l );
          vec3 e = mix( c, vec3( .34, .26, .16 ) * ( .30 + l * 7. ), max( red, dark * .62 ) );
          diffuseColor.rgb = mix( e * ( 1. - .25 * uLoin ), k, nmTex.b ); }
        float snowF = 0.;`
      );
  };
  m.customProgramCacheKey = () => 'tdpbr-allie';
  return m;
}

let kept = null; // maillage gardé d'une carte à l'autre
/** maillage des servants : géométrie partagée avec le fantassin ennemi s'il est déjà monté ; poses de servants et matière à eux */
export function crewMesh(model, max = MAX) {
  if (kept && kept.model === model) return kept.s;
  if (kept) {
    kept.s.lo.dispose();
    kept.s.dispose();
    kept.s.mesh.material.dispose();
    kept.tex && kept.tex.dispose();
  }
  const q = model.soldier,
    mat = allyMat(model.mat);
  let s,
    tex = null;
  if (q && Anim.buildAnimTexture) {
    // l'ennemi se passe des poses de servants : table de poses complète, à part
    tex = Anim.buildAnimTexture(q.restPivots, true);
    const from = {
      animTexture: tex,
      restPivots: q.restPivots,
      mesh: {
        geometry: q.mesh.geometry,
        customDepthMaterial: patchSoldier(new THREE.MeshDepthMaterial(), tex),
        customDistanceMaterial: patchSoldier(new THREE.MeshDistanceMaterial(), tex)
      }
    };
    s = makeSoldierMesh(null, patchSoldier(mat, tex, q.restPivots.joints), max, { from });
  } else s = makeSoldierMesh(model.scene, mat, max);
  if (s.look) s.look.rim.setRGB(0.16, 0.15, 0.12);
  s.lo = s.twin(max); // les mêmes, vus de loin : 350 triangles au lieu de 1800
  s.lo.far = true;
  kept = { model, s, tex };
  return s;
}
/** places des servants d'un assemblage : repères du modèle, sinon places de secours */
export function posts(A, type) {
  if (!A.crew || !A.crew.length)
    return (POST[type] || SPARE).map(([pose, x, y, z, rot], i) => ({ i, pose, part: 0, pos: new THREE.Vector3(x, y, z), rot, tier: '' }));
  // deux repères presque confondus (palier et branche) : un seul homme
  return A.crew.filter((c, n) => !A.crew.some((d, m) => m < n && d.part === c.part && d.pos.distanceTo(c.pos) < 0.5));
}

export class Crew {
  constructor(fx, height) {
    this.fx = fx;
    this.h = height;
    this.group = new THREE.Group();
    this.gone = []; // hommes d'une tour vendue ou remaniée, qui quittent la place
    this.t = 0;
    this.s = null;
    this.off = false; // équipe d'une carte refermée
    this.mun = null;
    this.audio = null;
    this.cam = null; // caméra de la scène, connue à la première image dessinée
    this.eye = new Float32Array(3);
    this.near2 = 0; // carré de la distance à la caméra sous laquelle un homme est dessiné en détail
    this.guns = 0; // fusils en train de tirer
    this.st = { a: 0, b: 0, k: 0, c: 0, d: 0, k2: 0, w: 0, mask: 0, bx: 0, bz: 0, blood: 0, sd: 0, char: 0, r: 1, g: 1, b2: 1 };
  }
  async load() {
    const m = await loadModel('soldat');
    // les unités montent le même modèle en parallèle : un instant de patience et sa géométrie est partagée
    for (let i = 0; i < 6 && !m.soldier; i++) await new Promise(ok => setTimeout(ok, 15));
    if (this.off) return; // carte quittée pendant son chargement : le maillage commun sert déjà à la suivante
    const s = (this.s = crewMesh(m));
    for (const q of [s, s.lo]) {
      q.begin();
      q.count = 0;
      q.mesh.name = 'servants';
      q.mesh.onBeforeRender = (r, scene, cam) => (this.cam = cam);
      this.group.add(q.mesh);
    }
  }
  /** équipe d'une tour ; fresh : elle accourt ; old : équipe précédente (amélioration), chacun rejoint sa nouvelle place */
  add(o, fresh, old) {
    const t = o.t,
      yaw = o.face,
      L = posts(o.A, t.type);
    o.crew = L.map((slot, n) => {
      const q = old && old.find(m => m.slot.i === slot.i),
        m = q || {
          x: t.x,
          y: o.gy,
          z: t.z,
          yaw,
          seed: Math.random() * 10,
          clip: 'idle',
          old: 'idle',
          ct: R(0, 4),
          ot: 0,
          mix: 1,
          look: 0,
          bx: 0,
          bz: 0,
          vx: 0,
          vz: 0,
          cov: 0,
          calm: 0,
          wait: 0,
          run: 0,
          ph: Math.random() * 4,
          next: R(1, 5),
          shots: 0,
          sh: 0,
          load: -1,
          row: 0
        };
      m.slot = slot;
      m.off = (n - (L.length - 1) / 2) * 0.55; // secteur surveillé
      const high = slot.pos.y + o.A.parts[slot.part].world.elements[13] > 1.7; // en haut d'un mirador : déjà à son poste
      if (fresh && !high) {
        // ils arrivent en courant de l'arrière, par petits écarts
        const a = yaw + Math.PI + R(-0.7, 0.7),
          d = R(1.5, 2.1);
        m.x = t.x + Math.sin(a) * d;
        m.z = t.z + Math.cos(a) * d;
        m.y = this.h(m.x, m.z);
        m.run = 1;
        m.wait = 0.25 + n * 0.18;
      } else if (q && !high) m.run = 1;
      else {
        m.run = 0;
        m.wait = fresh ? 0.4 : 0;
      }
      return m;
    });
    if (old) for (const m of old) if (!o.crew.includes(m)) this.leave(m, o);
  }
  /** emprise changée (voisine posée ou vendue) : chaque homme au sol garde son poste s'il est libre, sinon il court à la place la plus proche */
  place(o, road, low) {
    const E = o.E;
    if (!o.crew || !E) return;
    const c = Math.cos(E.by),
      s = Math.sin(E.by),
      X = E.x + E.ox,
      Z = E.z + E.oz,
      men = [];
    for (const m of o.crew) {
      const p = m.slot.pos,
        q = o.A.parts[m.slot.part],
        w = q.world.elements,
        x = p.x + w[12],
        z = p.z + w[14],
        ax = m.ax || 0,
        az = m.az || 0;
      m.ax = m.az = 0;
      m.out = false;
      if (q.parent >= 0 || p.y + w[13] > 0.6) continue; // il tourne avec la pièce, ou il est monté dessus
      let u = X + (x * c + z * s) * K,
        v = Z + (z * c - x * s) * K;
      if (taken(E, u, v, 0.04) || road.at(u, v) < 0.6 || low(u, v, E)) {
        const f = stand(E, u, v, road, men, low, F2);
        if (f) {
          u = f[0];
          v = f[1];
          const dx = (u - X) / K,
            dz = (v - Z) / K;
          m.ax = dx * c - dz * s - x;
          m.az = dx * s + dz * c - z;
        } else m.out = true;
      }
      men.push([u, v]);
      if (!m.run && Math.hypot(m.ax - ax, m.az - az) > 0.2) m.run = 1;
    }
  }
  /** la tour disparaît : les hommes s'éloignent en courant puis s'effacent */
  drop(o) {
    if (!o.crew) return;
    for (const m of o.crew) this.leave(m, o);
    o.crew = null;
  }
  leave(m, o) {
    if (this.gone.length > 14 || !o.t) return;
    const a = o.face + Math.PI + R(-0.9, 0.9);
    m.gx = m.x + Math.sin(a) * 2.2;
    m.gz = m.z + Math.cos(a) * 2.2;
    m.life = m.y - this.h(m.x, m.z) > 0.45 ? 0.3 : 1.7; // perché : il disparaît avec la tour
    m.run = 2;
    m.wait = 0;
    this.gone.push(m);
  }
  /** départ de coup : la pièce secoue ses servants */
  fire(o, k = 1) {
    if (!o.crew) return;
    const type = o.t.type,
      loud = (LOUD[type] || 0) * k;
    for (const m of o.crew) {
      const p = m.slot.pose;
      if (p === 'gunner') m.vz -= loud ? 2.2 * k : 0.55 * k;
      else if (type === 'sniper' && (p === 'prone' || p === 'kneel')) m.vz -= 3.4 * k;
      if (loud && p !== 'gunner') {
        m.vz += R(2, 3.4) * loud;
        m.vx += R(-1, 1) * loud;
      }
      if (p === 'load') m.load = -0.18; // le chargement commence une fois le tube revenu en batterie
    }
  }
  /** explosion ou tir de boss tout près : tout le monde se baisse ; servir la pièce prime sur les petits éclats répétés */
  scare(o, d, long = 1, r = 1) {
    if (!o.crew) return;
    const near = clamp(1.3 - d / 2.4, 0.3, 1);
    for (const m of o.crew) {
      m.vz += R(1.5, 3.2) * near;
      m.vx += R(-1.2, 1.2) * near;
      if (m.calm > 0 && long < 1.5) continue;
      const busy = FIXED[m.slot.pose] && o.since < 1;
      if (busy && r < 0.7 && long < 1.5) continue;
      m.cov = Math.max(m.cov, R(0.9, 1.6) * long * (busy ? 0.6 : 1));
      m.calm = m.cov + R(2, 4);
      m.shots = 0;
    }
  }

  // ---------------------------------------------------- image par image
  begin(dt) {
    this.t += dt;
    const s = this.s;
    if (!s) return;
    s.begin();
    s.lo.begin();
    const F = this.fx,
      d = F.cam ? F.cam.dist : 99,
      // homme par homme ; ils ne sont que quelques dizaines : jamais moins de 9 cases, même en qualité basse ou quand la foule resserre celle des ennemis
      far = Math.min(13, Math.max(9.5, 13 * F.k), Math.max(9, F.near ?? 99));
    this.near2 = this.cam ? far * far : 0;
    if (this.cam) {
      const w = this.cam.matrixWorld.elements;
      this.eye[0] = w[12];
      this.eye[1] = w[13];
      this.eye[2] = w[14];
    }
    const q = clamp((d - 8) / 10, 0, 1);
    s.mesh.material.userData.uLoin.value = q;
    if (s.look) s.look.rim.setRGB(0.16 + 0.22 * q, 0.15 + 0.2 * q, 0.12 + 0.14 * q);
    this.guns = 0;
  }
  /** équipe d'une tour ; show : tour visible à l'écran (ou assez proche pour que son ombre le soit) */
  sync(o, t, dt, world, show) {
    const L = o.crew,
      s = this.s;
    if (!L || !s) return;
    this.lying = t.type === 'sniper';
    const e = t.target && !t.target.dead ? t.target : null,
      off = t.off > 0,
      war = !!e || o.since < 1.2,
      per = t.s.rate ? 1 / t.s.rate : 2;
    for (const m of L) {
      if (m.wait > 0) {
        m.wait -= dt;
        continue;
      }
      if (m.out) continue;
      const slot = m.slot,
        P = m.ax && FIXED[slot.pose] ? 'kneel' : slot.pose, // loin de son pupitre, il prend son arme
        obj = o.objs[slot.part] || o.objs[0],
        E = obj.matrixWorld.elements,
        c = C3.copy(slot.pos);
      if (m.ax) {
        c.x += m.ax;
        c.z += m.az;
      }
      // le chargeur s'écarte de la culasse dès que l'obus est engagé : elle recule de près d'un mètre
      if (P === 'load' && slot.pos.z < -0.9 && Math.abs(slot.pos.x) < 0.5) {
        m.side = clamp((m.side ?? 1) + (m.load > 0 && m.load < 0.8 ? -5 : 3.5) * dt, 0, 1);
        c.x += sm(m.side) * (slot.pos.x > 0.1 ? 0.62 : -0.62);
      }
      // place dans le monde
      const X = E[0] * c.x + E[4] * c.y + E[8] * c.z + E[12],
        Y = E[1] * c.x + E[5] * c.y + E[9] * c.z + E[13],
        Z = E[2] * c.x + E[6] * c.y + E[10] * c.z + E[14],
        cap = Math.atan2(E[8], E[10]) + slot.rot;
      if (m.run) {
        if (!this.runTo(m, X, Y, Z, dt, t)) {
          if (show) this.runPose(m, dt, s);
          continue;
        }
        m.run = 0;
        m.look = wrap(m.yaw - cap);
        this.set(m, P, true);
      }
      m.x = X;
      m.y = Y;
      m.z = Z;
      if (m.cov > 0) m.cov -= dt;
      if (m.calm > 0) m.calm -= dt;
      if (off) m.cov = Math.max(m.cov, 0.3);
      // regard : la cible, sinon un secteur balayé lentement
      let want = 0;
      if (!FIXED[P]) {
        const turn = slot.part > 0 && o.A.parts[slot.part].name.startsWith('turret'),
          goal = e ? Math.atan2((e.rx ?? e.x) - X, (e.rz ?? e.z) - Z) : (turn ? cap : o.face + m.off) + 0.45 * Math.sin(this.t * 0.35 + m.seed * 3);
        want = wrap(goal - cap);
        if (turn) want = clamp(want, -0.5, 0.5);
      }
      m.look += clamp(wrap(want - m.look), -2.6 * dt, 2.6 * dt);
      m.yaw = cap + m.look;
      this.act(m, o, t, dt, P, e, war, per);
      if (m.load < 0 && m.load > -1) m.load = Math.min(0, m.load + dt);
      this.spring(m, dt);
      if (!show) continue;
      this.pose(m, dt, s);
      // appuis et inclinaison de la pièce : repère complet de la pièce, tourné vers le regard
      N.compose(c, Q.setFromAxisAngle(UP, slot.rot + m.look), s3.set(1, 1, 1));
      M.multiplyMatrices(obj.matrixWorld, N);
      this.put(m, s);
      if (m.clip === 'load' && m.load >= 0) this.carry(m, s, t);
      if (m.shots > 0) this.rifle(m, s, e, dt, world);
    }
  }
  /** choix de la pose */
  act(m, o, t, dt, P, e, war, per) {
    let want = P === 'load' || P === 'idle' ? 'idle' : P;
    if (P === 'load') {
      // un obus entre deux coups : le cycle tient dans la cadence de la pièce
      if (m.load === 0) m.load = 1e-4;
      if (m.load > 0) {
        // la culasse doit être refermée avant le coup suivant : il se presse si la pièce tire plus vite que prévu
        const dur = clamp(per * 0.86, 1.05, 2.4);
        m.load += Math.max(dt / dur, t.cd > 0.12 ? Math.min(dt / 0.85, ((1 - m.load) * dt) / (t.cd - 0.08)) : 0);
        want = 'load';
        if (m.load >= 1) m.load = -2;
      } else if (!war) want = 'idle';
    } else if (P === 'gunner') want = o.since < 0.16 ? 'gunnerfire' : 'gunner';
    // il se bouche les oreilles au départ du coup
    else if (P === 'cover') want = o.since < 1.4 || (e && t.cd < 0.5) ? 'cover' : 'idle';
    else if (P === 'spot') want = war || (this.t * 0.13 + m.seed) % 1 < 0.62 ? 'spot' : 'idle';
    else if (P === 'kneel') {
      want = war ? 'kneel' : (this.t * 0.07 + m.seed) % 1 < 0.7 ? 'kneel' : 'idle';
      if (t.type === 'sniper' ? o.since < 0.4 : m.shots > 0) want = 'kneelfire';
    }
    if (m.cov > 0) want = 'cover';
    // hommes armés sur la dalle : courtes rafales sur l'ennemi le plus proche
    if ((P === 'kneel' || P === 'aim') && t.type !== 'sniper' && dt > 0 && m.cov <= 0) {
      if (m.shots <= 0 && e && !e.E.fly && (m.next -= dt) <= 0) {
        m.next = R(1.6, 4.2);
        if (this.guns < 2 + 5 * this.fx.k && Math.hypot(e.x - m.x, e.z - m.z) < 3.4) m.shots = 2 + ((Math.random() * 4) | 0);
      }
      if (m.shots > 0) this.guns++;
      if (m.shots > 0 && !e) m.shots = 0;
    }
    this.set(m, want, want === 'cover');
  }
  /** change de pose en fondu */
  set(m, name, now) {
    const c = clip(name);
    m.name = name;
    if (c === m.clip || (m.mix < 0.55 && !now)) return;
    m.old = m.clip;
    m.ot = m.ct;
    m.clip = c;
    m.ct = c === 'load' ? 0 : (m.seed * 0.7) % 2;
    m.mix = 0;
  }
  spring(m, dt) {
    if (!m.vx && !m.vz && !m.bx && !m.bz) return;
    const h = Math.min(dt, 0.05);
    m.vx += (-150 * m.bx - 15 * m.vx) * h;
    m.vz += (-150 * m.bz - 15 * m.vz) * h;
    m.bx = clamp(m.bx + m.vx * h, -0.45, 0.45);
    m.bz = clamp(m.bz + m.vz * h, -0.45, 0.45);
    if (Math.abs(m.bx) + Math.abs(m.bz) < 0.002 && Math.abs(m.vx) + Math.abs(m.vz) < 0.02) m.bx = m.bz = m.vx = m.vz = 0;
  }
  pose(m, dt, s) {
    const st = this.st;
    m.ct += dt;
    m.ot += dt;
    m.mix = Math.min(1, m.mix + dt * (m.clip === 'gunnerfire' || m.old === 'gunnerfire' ? 14 : m.clip === clip('cover') ? 6.5 : 3.6));
    s.rows(st, m.clip, m.clip === 'load' && m.load >= 0 ? m.load * LOADT : m.ct);
    m.row = st.a;
    if (m.mix < 1) {
      s.rows(st, m.old, m.ot, true);
      st.w = 1 - sm(m.mix);
    } else st.w = 0;
    st.mask = m.clip === 'prone' && this.lying ? Anim.BIT.weapon : 0; // le fusil lourd fait partie du modèle
    st.bx = m.bx;
    st.bz = m.bz;
  }
  put(m, s) {
    const st = this.st,
      l = 0.94 + ((m.seed * 7.31) % 1) * 0.14;
    st.r = l * 1.02;
    st.g = l;
    st.b2 = l * 0.97;
    const e = M.elements,
      E = this.eye,
      q = (e[12] - E[0]) ** 2 + (e[13] - E[1]) ** 2 + (e[14] - E[2]) ** 2 < this.near2 ? s : s.lo;
    q.put(q.used++, M, st);
  }
  /** course vers (x,y,z) ; vrai quand l'homme est arrivé */
  runTo(m, x, y, z, dt, t) {
    const dx = x - m.x,
      dz = z - m.z,
      d = Math.hypot(dx, dz),
      v = 1.35 * dt;
    if (d < 0.05 || d < v) return true;
    m.x += (dx / d) * v;
    m.z += (dz / d) * v;
    m.yaw += clamp(wrap(Math.atan2(dx, dz) - m.yaw), -9 * dt, 9 * dt);
    // il monte sur la dalle en l'abordant
    const g = this.h(m.x, m.z),
      q = t ? 1 - clamp((Math.max(Math.abs(m.x - t.x), Math.abs(m.z - t.z)) - 0.42) / 0.16, 0, 1) : 0;
    m.y = g + (Math.max(g, y) - g) * sm(q);
    m.ph += v / K / CLIPS.run.stride;
    return false;
  }
  runPose(m, dt, s) {
    const st = this.st,
      c = CLIPS.run;
    s.rows(st, 'run', ((m.ph / c.cyc) * c.count) / c.fps);
    st.w = st.mask = st.bx = st.bz = 0;
    m.clip = m.old = 'run';
    m.name = 'run';
    m.ct = ((m.ph / c.cyc) * c.count) / c.fps;
    M.compose(p3.set(m.x, m.y, m.z), Q.setFromAxisAngle(UP, m.yaw), s3.setScalar(K * (m.k ?? 1)));
    this.put(m, s);
  }
  /** obus tenu à deux mains pendant le chargement */
  carry(m, s, t) {
    const T = m.load * LOADT;
    if (!this.mun || T < LOAD.take || T > LOAD.leave || t.type !== 'mortar') return;
    const r = s.restPivots;
    if (!r.handL || !r.handR) return;
    s.point(m.row, 'foreL', r.handL, hL).applyMatrix4(M);
    s.point(m.row, 'foreR', r.handR, hR).applyMatrix4(M);
    // tenu en travers, puis pointé vers la culasse
    const q = sm(clamp((T - LOAD.push + 0.5) / 0.5, 0, 1)),
      l = Math.hypot(hL.x - hR.x, hL.z - hR.z) || 1,
      dx = ((hL.x - hR.x) / l) * (1 - q) + Math.sin(m.yaw) * q,
      dz = ((hL.z - hR.z) / l) * (1 - q) + Math.cos(m.yaw) * q;
    this.mun.put('shell_155', (hL.x + hR.x) / 2, (hL.y + hR.y) / 2, (hL.z + hR.z) / 2, dx, 0, dz, 0, t.branch === 'B' ? 0.42 : 0.55);
  }
  /** rafale de fusil d'un homme armé : traçantes fines, sans effet sur la partie */
  rifle(m, s, e, dt, world) {
    if (!e || (m.sh -= dt) > 0 || m.mix < 0.8) return;
    m.sh = R(0.09, 0.14);
    if (--m.shots <= 0) return;
    const F = this.fx,
      r = s.restPivots.muzzle0;
    if (!r) return;
    const p = s.point(m.row, 'weapon', r, p3).applyMatrix4(M),
      tx = (e.rx ?? e.x) + R(-0.14, 0.14),
      tz = (e.rz ?? e.z) + R(-0.14, 0.14),
      ty = (e.ry ?? 0) + (e.E.soldier ? 0.3 : 0.2) + R(-0.08, 0.1);
    F.muzzle(p.x, p.y, p.z, 0.085, m.yaw, [4.4, 2.6, 1.1], { kind: 'mg' });
    F.trace(p.x, p.y, p.z, tx, ty, tz, 0.008, 5.5, 3, 1.1, 30, 0.6, 0, 0.8);
    m.vz -= 0.8;
    if (this.audio && Math.random() < 0.4) this.audio.play('enemy_rifle', p.x, p.z, 0.12, 1.12);
  }
  end(dt) {
    const s = this.s;
    if (!s) return;
    let n = 0;
    for (const m of this.gone) {
      m.life -= dt;
      if (m.life <= 0) continue;
      this.gone[n++] = m;
      this.runTo(m, m.gx, 0, m.gz, dt, null);
      m.y += (this.h(m.x, m.z) - m.y) * Math.min(1, dt * 8);
      m.k = clamp(m.life / 0.25, 0.01, 1);
      this.runPose(m, dt, s);
    }
    this.gone.length = n;
    for (let i = 0; i < 2; i++) {
      const q = i ? s.lo : s;
      q.used = Math.min(q.used, q.maxCount);
      q.cut = false; // seule l'arme est masquée : aucune plaie à dessiner
      q.count = q.used;
      q.update();
      q.mesh.visible = q.used > 0;
    }
  }
  clear() {
    this.off = true;
    this.gone.length = 0;
    if (this.s)
      for (const q of [this.s, this.s.lo]) {
        this.group.remove(q.mesh);
        q.mesh.onBeforeRender = () => {}; // le maillage reste en mémoire, pas cette partie
      }
    this.s = this.cam = null;
  }
}
