// Ennemis : infanterie animée (allures, tirs, réactions aux balles), barres de vie ; véhicules dans vehicles.js, morts et sang dans gore.js.
import * as THREE from '../../vendor/three.min.js';
import { loadModel, S } from './models.js';
import { Vehicles } from './vehicles.js';
import { ENEMIES } from '../data/enemies.js';
import { makeSoldierMesh, CLIPS, fireClip, FIRE_MAX } from './soldieranim.js';
import { Blood, Corpses } from './gore.js';

const M = new THREE.Matrix4(),
  v3 = new THREE.Vector3(),
  p3 = new THREE.Vector3(),
  q4 = new THREE.Quaternion(),
  sc = new THREE.Vector3(),
  UP = new THREE.Vector3(0, 1, 0),
  R = (a, b) => a + Math.random() * (b - a),
  wrap = a => ((((a + Math.PI) % 6.283185) + 6.283185) % 6.283185) - Math.PI;
/** taille affichée des fantassins : plus grands que nature pour rester lisibles quand toute la carte est à l'écran */
const SCALE = {
  soldat: 1.6,
  eclaireur: 1.56,
  blinde: 1.68,
  medic: 1.6,
  commando: 1.6
};
/** allure de base par type (les fusiliers varient d'un soldat à l'autre) */
const GAIT = {
  eclaireur: () => 'run',
  blinde: () => 'shield',
  commando: () => 'crouch',
  medic: s => (s < 0.5 ? 'walk' : 'run'),
  soldat: s => (s < 0.44 ? 'walk' : s < 0.84 ? 'patrol' : 'crouch')
};
/** ces types tirent sur les tours en marchant */
const SHOOTERS = { soldat: 1, commando: 1, eclaireur: 0.45 };

/** route au point (x,z) si elle passe sous une butte de tunnel : niveau des deux bouches, même quand un plateau la recouvre ; sinon null */
function under(tunnels, x, z) {
  for (const { line, box, y } of tunnels) {
    if (x < box[0] || x > box[1] || z < box[2] || z > box[3]) continue;
    const n = line.length - 1;
    let d = 0.5, // carré de la demi-largeur du passage (0,7 case)
      q = 0;
    for (let i = 0; i <= n; i++) {
      const e = (line[i][0] - x) ** 2 + (line[i][1] - z) ** 2;
      if (e < d) {
        d = e;
        q = i;
      }
    }
    if (q > 0 && q < n) return y[0] + ((y[1] - y[0]) * q) / n;
  }
  return null;
}

class Bars {
  constructor(max) {
    this.max = max;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    g.setAttribute('iA', this.a);
    g.setAttribute('iB', this.b);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        vertexShader: `attribute vec4 iA,iB; varying vec2 u; varying vec4 b; void main(){ u = position.xy * .5 + .5; b = iB; vec4 m = viewMatrix * vec4( iA.xyz, 1. ); m.xy += position.xy * vec2( iA.w, .032 + iA.w * .02 ); gl_Position = projectionMatrix * m; }`,
        fragmentShader: `varying vec2 u; varying vec4 b; void main(){ vec2 e = min( u, 1. - u ); float bd = step( .035 * b.w, e.x ) * step( .16, e.y ); vec3 c = mix( vec3( 1.1, .16, .06 ), vec3( .95, .75, .15 ), smoothstep( .2, .55, b.x ) ); c = mix( c, vec3( .30, .85, .28 ), smoothstep( .55, .8, b.x ) ); float f = step( u.x, b.x ); vec3 k = mix( vec3( .03 ), c, f ); if ( b.y > 0. && u.y > .62 ) k = mix( k, vec3( .55, .8, 1.3 ), step( u.x, b.y ) ); if ( b.z > .5 && f > .5 ) k = mix( k, vec3( .35, .65, 1.6 ), .6 ); gl_FragColor = vec4( k * bd, .82 ); }`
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
    const j = this.n++ * 4;
    this.a.array.set([x, y, z, w], j);
    this.b.array.set([hp, sh, frozen ? 1 : 0, 0.25 / Math.max(0.1, w)], j);
  }
  end() {
    this.g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    this.a.needsUpdate = this.b.needsUpdate = true;
  }
}

// le maillage animé d'un type de soldat est construit une seule fois puis réutilisé d'une carte à l'autre
async function soldier(t) {
  const m = await loadModel(t);
  if (!m.soldier) {
    m.soldier = makeSoldierMesh(m.scene, m.mat, t === 'soldat' ? 260 : 220);
    m.onfree = () => m.soldier.dispose();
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
    this.low = (x, z) => (this.tun && under(this.tun, x, z)) ?? low(x, z); // sol des unités, sous les buttes des tunnels
    this.gore = true; // sang et démembrement (réglage)
    this.onShot = null; // (x, z, nom, volume) : sons, branché par la scène
    this.veh = new Vehicles(fx, this.low);
    this.group.add(this.veh.group);
    this.blood = new Blood(fx, this.low);
    this.group.add(this.blood.group);
    this.dead = new Corpses(this, this.blood);
    this.bars = new Bars(400);
    this.group.add(this.bars.mesh);
    this.t = 0;
    this.firing = 0; // soldats en train de tirer
    this.st = { a: 0, b: 0, k: 0, c: 0, d: 0, k2: 0, w: 0, mask: 0, bx: 0, bz: 0, blood: 0, sd: 0, char: 0, r: 1, g: 1, b2: 1 };
  }
  /** types : ennemis présents dans le niveau ; tint : teinte de camouflage du thème */
  async load(types, tint, snow, onStep) {
    this.tint = new THREE.Color(tint);
    await Promise.all([
      this.blood.load().catch(e => console.warn('sang', e.message)),
      ...types
        .filter(t => !this.veh.sets[t] && !this.sol[t])
        .map(async t => {
          if (ENEMIES[t].soldier) {
            const m = await soldier(t).catch(() => soldier('soldat')),
              s = m.soldier;
            // les fantassins sont petits à l'écran : teinte et éclairage un peu plus clairs pour rester lisibles
            this.paint(m.mat, 0.7, 0, 2.6, 1.45);
            this.sol[t] = s;
            s.begin();
            s.count = 0;
            this.group.add(s.mesh);
          } else {
            const m = await loadModel(t).catch(() => loadModel('tank'));
            this.paint(m.mat, /boss/.test(t) ? 0.35 : 0.6, snow * 0.12);
            this.veh.add(t, m);
          }
          onStep && onStep();
        })
    ]);
  }
  paint(mat, amt, snow, fill = 1.7, lum = 1) {
    mat.defines.FURTIF = ''; // seuls les ennemis paient le coût du tramage
    mat.userData.u.uFillAmt.value = fill;
    mat.userData.u.uTint.value.copy(this.tint).multiplyScalar(lum);
    mat.userData.u.uTintAmt.value = amt;
    mat.userData.u.uSnow.value = snow;
  }
  altitude(e) {
    const E = e.E;
    return E.fly ? E.alt + Math.sin(this.t * 1.7 + e.seed * 9) * 0.05 : 0;
  }
  /** véhicule que la règle du jeu cache (son centre est sous terre) mais dont l'arrière ou l'avant est encore dans la bouche du tunnel */
  peeks(e, map) {
    const s = this.veh.sets[e.type];
    if (!s) return false;
    const rear = 0.5 - s.hull.z0 * s.scale,
      front = 0.5 + s.hull.z1 * s.scale;
    return map.paths[e.path].hid.some(h => e.s > h[0] && e.s < h[1] && (e.s - h[0] < rear || h[1] - e.s < front));
  }
  sync(world, a, dt) {
    this.t += dt;
    if (!this.tun) this.tun = world.map.tunnels.map(t => ({ line: t.line, box: t.box, y: t.ends.map(o => this.low(o.x, o.z)) }));
    this.towers = world.towers;
    if (this.gore !== this.red) {
      // réglage changé en pleine partie : le sang déjà versé disparaît
      if (this.red && !this.gore) {
        this.blood.clear();
        this.dead.clean();
      }
      this.red = this.gore;
    }
    const F = this.fx,
      t = this.t;
    this.veh.begin();
    this.firing = 0;
    for (const e of world.enemies) if (!e.dead && e.an && e.an.shots > 0) this.firing++;
    // de loin (vue d'ensemble), maillage allégé : 0,3 fois les triangles, sans différence visible à cette taille
    const far = 13 * F.k,
      dist = F.cam ? F.cam.dist : 99;
    this.far = dist > (this.far ? far * 0.94 : far);
    for (const k in this.sol) {
      this.sol[k].begin();
      this.sol[k].far = this.far;
    }
    this.bars.begin();
    for (const e of world.enemies) {
      if (e.dead) continue;
      const E = e.E,
        x = e.px + (e.x - e.px) * a,
        z = e.pz + (e.z - e.pz) * a,
        yaw = Math.atan2(e.dx, e.dz),
        vis = e.vis || e.reveal > 0;
      e.ryaw = e.ryaw === undefined ? yaw : e.ryaw + (((((yaw - e.ryaw) % 6.2832) + 9.4248) % 6.2832) - 3.1416) * Math.min(1, dt * 9);
      const gy = E.fly ? this.h(x, z) : this.low(x, z),
        alt = this.altitude(e),
        y = gy + alt;
      e.rx = x;
      e.ry = y;
      e.rz = z;
      if (e.hid && (E.soldier || !this.peeks(e, world.map))) continue; // dans un tunnel
      const fr = e.stun > 0,
        hit = Math.max(0, 1 - (world.t - (e.hit ?? -9)) * 9),
        hpf = e.hp / e.max;
      let r = 1 + hit * 0.5,
        g = 1 + hit * 0.35,
        b = 1 + hit * 0.2;
      if (e.burnT > 0) {
        r *= 1.25;
        g *= 0.8;
        b *= 0.6;
      }
      if (fr || e.empSlow > 0) {
        r *= 0.7;
        b *= 1.6;
        g *= 1.05;
      }
      if (!vis) {
        r = -1;
      }
      if (E.soldier) {
        const s = this.sol[e.type];
        if (!s) continue;
        this.walk(e, s, world, x, y, z, dt, fr, r, g, b);
      } else {
        this.veh.sync(e, { x, y, z, gy, vis, fr, hpf, r, g, b, world, dt });
      }
      if (vis && !e.hid && !E.boss && (hpf < 0.999 || e.shield < e.shieldMax))
        this.bars.add(
          x,
          y + (E.soldier ? 0.86 : E.fly ? 0.42 : 0.38 + E.r * 0.85),
          z,
          E.soldier ? 0.18 : 0.16 + E.r * 0.5,
          Math.max(0, hpf),
          e.shieldMax ? e.shield / e.shieldMax : 0,
          fr
        );
    }
    this.blood.step(dt, world.map);
    this.dead.step(dt);
    this.veh.step(dt);
    this.veh.end();
    for (const k in this.sol) {
      const s = this.sol[k];
      s.count = s.used;
      s.update && s.update();
      s.mesh.visible = s.used > 0;
    }
    this.bars.end();
  }
  // ---------------------------------------------------------------- fantassins vivants
  /** état d'animation d'un soldat : phase de marche, seconde pose en fondu, ressort du buste, tir */
  anim(e, s, x, z) {
    let base = (GAIT[e.type] || GAIT.soldat)((e.seed * 7.3) % 1);
    if (base === 'shield' && !s.restPivots.shield) base = 'walk'; // modèle de remplacement, sans bouclier : cette allure n'y est pas calculée
    return {
      x,
      z,
      k: S * (SCALE[e.type] || 1.6) * (0.95 + e.seed * 0.1),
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
      sd: Math.floor(Math.random() * 60), // tirage des plaies
      row: 0
    };
  }
  walk(e, s, world, x, y, z, dt, stun, r, g, b) {
    const a = e.an || (e.an = this.anim(e, s, x, z)),
      st = this.st,
      over = world.state === 'won' || world.state === 'lost',
      yaw = e.ryaw + Math.sin(e.seed * 50 + this.t * 0.9) * 0.05;
    // la phase suit la distance réellement parcourue à l'écran : les pieds ne glissent pas
    let ds = Math.hypot(x - a.x, z - a.z);
    if (ds > 0.6) ds = 0;
    a.x = x;
    a.z = z;
    const slow = e.speed ? 1 - (e.v ?? e.speed) / e.speed : 0;
    a.slow += (slow - a.slow) * Math.min(1, dt * 6);
    if (over) {
      a.fire = a.shots = 0;
      a.clip = null;
    } else this.aimFire(e, a, world, x, z, dt, stun);
    // seconde pose : étourdi, debout en joue quand la partie est finie, tir, pas alourdis (barbelés, IEM), course accroupie sous le feu
    const want = stun
      ? 'stun'
      : over
        ? 'aim'
        : a.clip
          ? a.clip
          : a.slow > 0.27
            ? 'wade'
            : world.t - (e.hit ?? -9) < 1.8 && (a.base === 'walk' || a.base === 'patrol')
              ? 'crouch'
              : null;
    if (want !== a.sec) {
      a.w -= dt * 7;
      if (a.w <= 0 || !a.sec) {
        a.w = 0;
        a.sec = want;
      }
    } else if (want) a.w = Math.min(1, a.w + dt * (want === 'stun' ? 4 : 5));
    const c = CLIPS[a.base],
      c2 = a.sec && CLIPS[a.sec],
      w = a.w * a.w * (3 - 2 * a.w),
      stride = c2 && c2.stride ? c.stride + (c2.stride - c.stride) * w : c.stride;
    a.ph += ds / a.k / stride;
    a.ts += dt;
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
      const l = Math.hypot(a.bx, a.bz);
      if (l > 0.6) {
        a.bx *= 0.6 / l;
        a.bz *= 0.6 / l;
      } else if (l < 0.002 && Math.abs(a.vx) + Math.abs(a.vz) < 0.02) a.bx = a.bz = a.vx = a.vz = 0;
    }
    st.bx = a.bx;
    st.bz = a.bz;
    st.mask = 0;
    st.blood = this.gore ? a.blood : 0;
    st.sd = a.sd;
    st.char = e.burnT > 0 ? Math.min(0.6, (a.char = (a.char || 0) + dt * 0.3)) : a.char || 0;
    st.r = r;
    st.g = g;
    st.b2 = b;
    M.compose(v3.set(x, y, z), q4.setFromAxisAngle(UP, yaw), sc.setScalar(a.k));
    a.row = w > 0.5 ? st.c : st.a;
    if (a.fire) this.shoot(e, a, s, world);
    s.put(s.used++, M, st);
    if (e.burnT > 0 && Math.random() < dt * 11 * this.fx.k)
      this.fx.flame(x + R(-0.06, 0.06), y + R(0.08, 0.4), z + R(-0.06, 0.06), R(0.12, 0.18), 0, 0.5, 0, 0.45);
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
    if (this.firing > 2 + 5 * this.fx.k || Math.random() > SHOOTERS[e.type]) return;
    let q = null,
      d = 4.6;
    for (const t of world.towers) {
      const l = Math.hypot(t.x - x, t.z - z);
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
    F.enemyShot(m.x, m.y, m.z, t.x + R(-0.2, 0.2), this.h(t.x, t.z) + R(0.25, 0.65), t.z + R(-0.2, 0.2), 'rifle');
    this.push(e, a, -dx / l, -dz / l, 0.7);
    this.dead.snd('enemy_rifle', m.x, m.z, 0.3, 0.11);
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
    a.blood = Math.min(0.62, a.blood + (fast ? 0.03 : 0.09));
    if (this.t < a.fxT || this.t < (this.fxT || 0)) return;
    a.fxT = this.t + R(0.1, 0.18);
    this.fxT = this.t + 0.022 / this.fx.k;
    const y = e.ry + R(1.05, 1.5) * a.k;
    if (this.gore) {
      this.blood.burst(e.rx, y, e.rz, dx, dz, fast ? 0.5 : 0.38, 0.7);
      if (Math.random() < 0.3) this.blood.splat(e.rx, e.rz, dx, dz, R(0.15, 0.26));
    } else this.fx.puff(e.rx, y, e.rz, 0.13, 0.42, 0.35, 0.4, 0.1);
    this.dead.snd(this.gore ? 'impact_flesh' : 'impact_dirt', e.rx, e.rz, 0.22, 0.09);
  }
  /** mort d'un ennemi : corps ou épave ; ev : évènement 'kill' {dt, w, dx, dz, pow, near} */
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
    for (const k in this.sol) this.group.remove(this.sol[k].mesh);
    this.bars.g.dispose();
    this.bars.mesh.material.dispose();
  }
}
