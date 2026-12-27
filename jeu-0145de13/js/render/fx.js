// Effets : particules instanciées, étincelles et traçantes calculées par la carte graphique, faisceaux, traces au sol, explosions.
import * as THREE from '../../vendor/three.min.js';
import { loadTex } from './pbr.js';
import { noiseTexture } from './noise.js';

const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};
/** le même en octogone : une bouffée ronde n'occupe pas les coins de son carré, qui coûtent autant à remplir que le reste */
const octo = () => {
  const g = quad(),
    t = 0.4142;
  g.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-t, -1, 0, t, -1, 0, 1, -t, 0, 1, t, 0, t, 1, 0, -t, 1, 0, -1, t, 0, -1, -t, 0]), 3)
  );
  g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7]);
  return g;
};
const at = (g, n, k, s) => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(k * s), s);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(n, a);
  return a;
};
/** plusieurs attributs par instance entrelacés dans un seul tampon : un seul envoi à la carte graphique par image */
const lace = (g, names, max) => {
  const b = new THREE.InstancedInterleavedBuffer(new Float32Array(max * names.length * 4), names.length * 4, 1);
  b.setUsage(THREE.DynamicDrawUsage);
  names.forEach((n, i) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(b, 4, i * 4)));
  return b;
};
/**
 * Caméra, tenue à jour par FX.view : axes (droite, haut, avant), position, focales. cov : écrans entiers couverts par les particules de l'image ;
 * nk : seuil de taille à l'écran au-delà duquel une nappe s'efface, kp : part des fumées dessinées ; ils baissent quand trop de nappes se
 * superposent (voir Batch.update). foc : distance du point regardé, 0 en vue d'ensemble.
 */
export const CAM = {
  rx: 1,
  ry: 0,
  rz: 0,
  ux: 0,
  uy: 0.47,
  uz: -0.88,
  dx: 0,
  dy: -0.88,
  dz: -0.47,
  x: 0,
  y: 30,
  z: 15,
  fy: 0,
  fx: 0,
  cov: 0,
  nk: 1,
  kp: 1,
  foc: 0
};
/**
 * Écrans entiers de particules supportés avant d'éclaircir les fumées : chaque couche coûte autant qu'un écran de terrain, même presque transparente.
 * Un appareil qui peine en supporte moins (voir FX.view).
 */
const VOILE = 1.3,
  /** en vue d'ensemble, une bouffée de fumée sur cinq n'est pas dessinée, les autres sont un peu plus denses : même voile, moins de couches */
  LOIN = 0.8,
  /**
   * Fumées et poussières de toutes les recettes, tours et véhicules compris : part de la durée et de la taille finale que chaque bouffée garde.
   * Elle s'ouvre aussi fort (sa taille de départ ne bouge pas, elle gonfle deux fois plus vite), puis libère la vue.
   */
  VIE = 0.5,
  AMPLEUR = 0.72,
  /** opacité sous laquelle une particule ne se voit plus, mais se paie encore */
  RIEN = 0.012,
  /** v3.3, la route reste lisible : passé ce délai (s) après le coup, une explosion n'a plus ni flamme, ni fumée, ni braise au-dessus d'elle */
  RESTE = 1.8,
  /** feu au sol d'une explosion : durée au plus (s), dernières flammèches comprises */
  FEU = 1.2,
  /** brûlures et cratères : pleins, puis effacement (s) */
  TRACE = [6, 18];
/** étage entier réservé, dans le numéro d'image, à la planche d'une particule du lot trié (voir Pool) */
const ETAGE = 8192;
let rang = 0;
const PX = { value: 0.0008 },
  /** lumière ambiante appliquée aux fumées et à la terre (sombre la nuit) */
  LIT = { value: new THREE.Color(1, 1, 1) },
  R = (a, b) => a + Math.random() * (b - a),
  TAU = Math.PI * 2,
  /** lot de fumées chargé au-delà de 40 % : dissipation jusqu'à 1 + 0,6 x RUSH fois plus rapide */
  RUSH = 5,
  TERRE = [0, 0, 0],
  /** braises et éclats : orangé de métal chaud, jamais néon */
  EMBER = [4.4, 1.9, 0.55],
  /** roche en fusion soulevée par un coup dans la lave */
  MOLTEN = [2.6, 0.72, 0.1],
  /** planches d'un pont */
  BOIS = [0.42, 0.31, 0.2];
/** hauteur (cases) de la gerbe de terre de chaque arme : toute l'échelle de puissance des explosions en découle (un homme mesure 0,52 case) */
export const POWER = {
  gun25: 0.6,
  gau8: 1.3,
  gun40: 1.3,
  shell105: 1.85,
  gun105: 2.6,
  shell120: 2.4,
  mortar: 2,
  arty: 3.1,
  rocket: 4,
  bomb: 6,
  cruise: 9.8
};

/**
 * Lot plein : place à reprendre pour un nouvel effet. Parmi quelques éléments tirés au sort, celui à qui il reste le moins à montrer
 * (q : opacité restante x taille finale, tenu à jour à chaque image ; infini tant qu'il n'a pas été vu). Un grand panache ne s'éteint donc
 * jamais d'un coup au profit de petites bouffées.
 */
const faint = L => {
  let j = 0,
    m = Infinity;
  for (let i = 0; i < 16; i++) {
    const k = (Math.random() * L.length) | 0;
    if (L[k].q < m) {
      m = L[k].q;
      j = k;
    }
  }
  return j;
};

/**
 * Fiche d'une particule. Les recettes ne donnent que les champs utiles, elle les a tous : une seule forme d'objet,
 * la mise à jour va plus vite et ne laisse pas de déchets à chaque image.
 */
class Puff {
  constructor(o) {
    this.set(o);
  }
  set(o) {
    this.x = o.x;
    this.y = o.y;
    this.z = o.z;
    this.mv = o.vx !== undefined;
    this.vx = o.vx || 0;
    this.vy = o.vy || 0;
    this.vz = o.vz || 0;
    this.drag = o.drag || 0;
    this.grav = o.grav || 0;
    this.gy = o.gy ?? 0.02;
    this.t = -(o.wait || 0);
    this.life = o.life || 1;
    this.fin = o.fin || 0;
    this.fout = o.fout ?? 0.4;
    this.s0 = o.s0;
    this.s1 = o.s1 ?? o.s0;
    this.rot = o.rot || 0;
    this.vr = o.vr || 0;
    this.up = o.up || 0;
    this.k = o.k || 0;
    this.lp = o.lp || 0;
    this.f0 = o.f0 || 0;
    this.df = o.f1 === undefined ? 0 : o.f1 - this.f0;
    this.fi = o.f1 ? 0.999 : 0;
    this.fe = o.fe || 0;
    this.fl = o.fl ? 4096 : 0;
    this.a = o.a ?? 1;
    this.r = o.r ?? 1;
    this.g = o.g ?? 1;
    this.b = o.b ?? 1;
    this.tint = o.r1 !== undefined;
    this.r1 = o.r1 ?? 1;
    this.g1 = o.g1 ?? 1;
    this.b1 = o.b1 ?? 1;
    this.ce = o.ce || 3;
    this.em = o.em || 0;
    this.one = !!o.one;
    this.big = !!o.big;
    this.go = false; // colonne qui se dissipe plus tôt que prévu
    this.vu = false; // déjà montrée
    this.q = Infinity; // ce qu'il lui reste à montrer (voir faint)
    this.h = rang = (rang + 0.618034) % 1; // tirage qui décide des fumées gardées (voir CAM.kp)
    return this;
  }
}

/** lot de particules partageant une planche ; mode 0 = alpha prémultiplié, 1 = additif ; o.mix = fondu entre images, o.lit = éclairé par l'ambiance */
export class Batch {
  constructor(tex, cols, rows, max, o = {}) {
    this.max = max;
    this.cols = cols;
    this.rows = rows;
    this.L = [];
    this.o = o;
    this.sc = 1;
    this.n = 0; // instances écrites à la dernière image
    // lot de fumées (celui des effets, celui des véhicules) : planche de 64 images, éclairée
    this.fume = !!o.lit && cols * rows === 64;
    this.libre = o.pool ? [] : null; // fiches éteintes, reprises par les suivantes : personne ne garde celles du lot trié
    if (o.pool) {
      // dessinée par le lot trié commun : seulement des tableaux, ni géométrie ni matière
      this.tex = tex;
      this.a = { array: new Float32Array(max * 12) };
      this.z = new Float32Array(max); // éloignement de chacune
      return;
    }
    const puff = this.fume, // bords de case adoucis, et la bouffée grossit au fil des images (rayon utile ci-dessous)
      g = (this.g = puff ? octo() : quad());
    this.a = lace(g, ['iA', 'iB', 'iC'], max);
    g.instanceCount = 0;
    this.m = new THREE.ShaderMaterial({
      uniforms: {
        t: { value: tex },
        g: { value: new THREE.Vector2(cols, rows) },
        add: { value: o.add ? 1 : 0 },
        fog: { value: new THREE.Color(0) },
        li: o.lit ? LIT : { value: new THREE.Color(1, 1, 1) }
      },
      transparent: true,
      side: THREE.DoubleSide, // les particules posées au sol sont vues par l'arrière
      depthWrite: false,
      depthTest: !o.top,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: o.add ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
      blendEquation: THREE.AddEquation,
      vertexShader: `attribute vec4 iA,iB,iC; varying vec2 vU,vV; varying vec4 vC; varying float vF; uniform vec2 g; uniform vec3 li;
        void main(){ float s = iA.w, r = iB.x, k = iB.z, f0 = iB.y, fl = step( 4096., f0 ); f0 -= 4096. * fl;
          vec2 q = position.xy * ${puff ? 'min( .98, .5 + .012 * f0 )' : (o.crop || 1).toFixed(2)}, uv0 = q * .5 + .5; if ( k < 0. ) q.x *= -k; float c = cos( r ), n = sin( r ); q = mat2( c, n, -n, c ) * q; vec4 mv; uv0.x = mix( uv0.x, 1. - uv0.x, fl );
          if ( k > .5 && k < 1.5 ) { mv = viewMatrix * vec4( iA.xyz + vec3( q.x, 0., q.y ) * s, 1. ); }
          else if ( k > 9.5 && k < 19. ) { vec3 R = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] ), U = normalize( vec3( 0., .66, 0. ) + .34 * vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] ) ); float h = position.y * .5 + .5 - ${(o.foot || 0).toFixed(3)}; vec2 w = mat2( c, n, -n, c ) * vec2( position.x * .5 * ( k - 10. ), h ) * s; mv = viewMatrix * vec4( iA.xyz + R * w.x + U * w.y, 1. ); mv.xyz *= max( .3, 1. + s * ${(o.near || 0.35).toFixed(2)} / mv.z ); }
          else if ( k > 19. ) { float h = position.y * .5 + .5 - ${(o.foot || 0).toFixed(3)}; vec2 w = mat2( c, n, -n, c ) * vec2( position.x * .5 * ( k - 20. ), h * iB.w ) * s; mv = viewMatrix * vec4( iA.xyz + vec3( w.x, 0., w.y ), 1. ); }
          else { mv = viewMatrix * vec4( iA.xyz, 1. ); mv.xy += q * s * vec2( 1., k > 1.5 ? k - 1. : 1. ); mv.xyz *= max( .3, 1. + s * ${(o.near || 0.35).toFixed(2)} / mv.z ); }
          gl_Position = projectionMatrix * mv; float f = floor( f0 ); vF = f0 - f; vec2 cell = vec2( mod( f, g.x ), floor( f / g.x ) ); vU = vec2( cell.x + uv0.x, cell.y + 1. - uv0.y ) / g;
          f = ${o.loop ? 'mod( f + 1., g.x * g.y )' : 'min( f + 1., g.x * g.y - 1. )'}; cell = vec2( mod( f, g.x ), floor( f / g.x ) ); vV = vec2( cell.x + uv0.x, cell.y + 1. - uv0.y ) / g;
          vC = vec4( iC.rgb * mix( li, vec3( 1. ), ${o.shade ? '0.' : 'iB.w'} ), iC.a ); }`,
      fragmentShader: `uniform sampler2D t; uniform vec2 g; uniform float add; varying vec2 vU,vV; varying vec4 vC; varying float vF; void main(){ vec4 c = texture2D( t, vU ); ${o.mix && !puff ? 'c = mix( c, texture2D( t, vV ), vF );' : ''} ${puff ? 'vec2 b = fract( vU * g ); b = min( b, 1. - b ); c.a *= smoothstep( .025, .1, min( b.x, b.y ) );' : ''} ${o.lum ? 'float a = c.a * vC.a; vec3 col = c.rgb * vC.rgb * a;' : o.add ? 'float a = vC.a; vec3 col = c.rgb * c.a * vC.rgb * a;' : 'float a = c.a * vC.a; vec3 col = c.rgb * vC.rgb * a;'} gl_FragColor = vec4( col, add > .5 ? 0. : a ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = o.order || 5;
  }
  /**
   * o.foot : hauteur du pied dans l'image (part de la case), pour les sprites dressés ou couchés ; o.shade : ombre portée, jamais éclairée ; o.cap : remplissage au plus, en écrans entiers.
   * o.crop : part utile de l'image, le bord vide n'est pas dessiné ; o.ray : [au départ, gagnée par case] ; o.rond : dessinée en octogone ; o.near : avance vers la caméra, en tailles, sans changer l'image : évite que le sol coupe le bas des grandes particules.
   * p : {x,y,z, vx,vy,vz, life, wait, s0,s1, rot,vr, r,g,b,a, r1,g1,b1 (couleur finale), ce (vitesse du passage à cette couleur), em (0 éclairé à 1 lumineux), f0,f1 (images), fe (allure),
   *      fl (miroir), up (décalage vers le haut de l'écran, en tailles), drag, grav, gy (sol), fin,fout, lp (images par seconde, en boucle : planches o.loop),
   *      k : 0 face caméra, 1 au sol, 1 à 9 étiré, <0 étiré dans son axe, 10 + l/h dressé (x,y,z = pied, s = hauteur), 20 + l/h couché au sol dans le cap rot (em = allongement),
   *      one (vrai : montrée une seule image, pour ce qui est redonné à chaque image), big (vrai : garde toute sa durée quand le lot est plein)}
   */
  add(o) {
    const L = this.L,
      p = this.libre?.length ? this.libre.pop().set(o) : new Puff(o);
    if (this.fume) {
      p.life *= VIE;
      p.s1 = Math.max(p.s0, p.s1 * AMPLEUR);
    }
    if (L.length < this.max) L.push(p);
    else {
      const j = faint(L);
      if (this.libre) this.libre.push(L[j]);
      L[j] = p;
    }
    return p;
  }
  update(dt) {
    const L = this.L,
      A = this.a.array,
      libre = this.libre,
      // une fumée change d'image plus vite que l'écran : le fondu entre deux images, une lecture de plus par point, n'y montrerait rien
      mix = this.o.mix && !this.fume,
      zoom = CAM.fy, // nul tant que la caméra n'est pas connue : rien n'est écarté
      // une nappe plus grande que l'écran ne montre plus rien et coûte tout l'écran : elle s'efface en approchant de la caméra
      h0 = this.o.vif ? 0.9 : 0.8 * CAM.nk,
      h1 = this.o.vif ? 2.2 : 1.8 * CAM.nk,
      // colonne de fumée épaisse : au-delà de quelques nappes le fond est déjà caché ; on en dessine une partie, chacune un peu plus dense
      // (les flammes s'ajoutent les unes aux autres : la moitié suffit toujours)
      kp = this.o.vif || !zoom ? 1 : this.o.add ? Math.max(0.5, CAM.kp + 0.2) : CAM.kp,
      // vue rapprochée : fumée et terre qui flottent devant la scène regardée s'éclaircissent, la mêlée reste visible derrière
      fd = this.o.lit && CAM.foc ? CAM.foc * 0.62 : 0,
      pow = Math.min(2.4, 1 / kp),
      full = L.length / this.max,
      wane = this.o.soot && CAM.foc ? 0.6 : 0, // vue rapprochée : la boule de feu éteinte ne reste pas en voile devant la mêlée
      soot = this.fume,
      sc = this.sc,
      Z = this.z,
      et = (this.slot || 0) * ETAGE,
      // lot chargé : tout se dissipe plus vite, en fondu, au lieu d'être coupé net faute de place (les grands panaches y échappent)
      rush = this.o.rush && full > 0.4 ? dt * (1 + (full - 0.4) * RUSH) : dt;
    let n = 0,
      j = 0,
      cov = 0,
      ar = 0;
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      if (p.one && p.vu && dt > 0) {
        if (libre) libre.push(p);
        continue;
      }
      p.t += p.t > 0 && !p.big ? rush : dt;
      if (p.t >= p.life) {
        if (p.vu) {
          if (libre) libre.push(p);
          continue;
        }
        p.t = p.life * 0.4; // plus brève que l'image (jeu accéléré, écran à 30 Hz) : montrée une fois quand même
      }
      L[n++] = p;
      if (p.t < 0) continue;
      if (p.mv) {
        const d = p.drag ? Math.exp(-p.drag * dt) : 1;
        p.vx *= d;
        p.vy = p.vy * d - p.grav * dt;
        p.vz *= d;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (p.grav && p.y < p.gy) {
          p.y = p.gy;
          p.vy *= -0.35;
          p.vx *= 0.6;
          p.vz *= 0.6;
        }
      }
      p.vu = true;
      const f = p.one ? 0 : p.t / p.life,
        left = f > 1 - p.fout ? (1 - f) / p.fout : 1;
      p.q = p.a * left * p.s1;
      p.rot += p.vr * dt;
      const s = (p.s0 + (p.s1 - p.s0) * (1 - (1 - f) * (1 - f))) * sc,
        up = p.up * s;
      ar += p.k > 19 ? s * s * (p.k - 20) * p.em * 0.25 : p.k > 9.5 ? s * s * (p.k - 10) * 0.25 : p.k < 0 ? -p.k * s * s : s * s;
      const al = p.a * left * (f < p.fin ? f / p.fin : 1);
      let vis = 1 - wane * f,
        far = 0;
      if (kp < 1 && p.h > kp && !p.one) vis *= 1 - (p.h - kp) * 12;
      if (al * vis < RIEN) continue;
      if (zoom) {
        const ex = p.x - CAM.x,
          ey = p.y - CAM.y,
          ez = p.z - CAM.z,
          d = ex * CAM.dx + ey * CAM.dy + ez * CAM.dz,
          q = s * (p.k > 19 ? Math.max(1, p.em) : p.k > 9.5 ? 1 : p.k > 2 ? p.k - 1 : p.k < -1 ? -p.k : 1); // rayon qui l'enferme
        far = d;
        if (d < -q) continue; // derrière la caméra
        const e = Math.max(d, 0.05),
          hy = (s * zoom * (p.k > 9.5 ? 0.75 : 1)) / e, // dressée, s est sa hauteur entière
          w = e / CAM.fx + q * 1.5,
          u = ex * CAM.rx + ey * CAM.ry + ez * CAM.rz;
        if (u > w || u < -w) continue; // hors champ
        if (p.k < 0.5 || (p.k > 1.5 && p.k < 19)) {
          if (hy > h0) {
            if (hy >= h1) continue;
            const f = (hy - h0) / (h1 - h0);
            vis *= 1 - f * f * (3 - 2 * f);
          }
          if (d < fd) vis *= 0.3 + 0.7 * Math.max(0, d / fd) * Math.max(0, d / fd);
          if (al * vis < RIEN) continue;
          cov += Math.min(1, (s * CAM.fx) / e) * Math.min(1, hy);
        }
      }
      A[j] = p.x + CAM.ux * up;
      A[j + 1] = p.y + CAM.uy * up;
      A[j + 2] = p.z + CAM.uz * up;
      A[j + 3] = s;
      A[j + 4] = p.rot;
      const fe = p.fe ? Math.pow(f, p.fe) : f;
      A[j + 5] = (p.lp ? (p.f0 + p.t * p.lp) % (this.cols * this.rows) : mix ? p.f0 + p.df * fe : Math.floor(p.f0 + (p.df + p.fi) * fe)) + p.fl + et;
      A[j + 6] = p.k;
      if (p.tint) {
        const q = 1 - Math.pow(1 - f, p.ce);
        A[j + 8] = p.r + (p.r1 - p.r) * q;
        A[j + 9] = p.g + (p.g1 - p.g) * q;
        A[j + 10] = p.b + (p.b1 - p.b) * q;
        A[j + 7] = p.em * (1 - q);
      } else if (soot && p.r < 0.12) {
        // fumée d'hydrocarbure : noire en sortant du feu, elle grisonne et se déchire en montant, on voit la bataille au travers
        const q = f * (2 - f) * (1 - p.r / 0.12);
        A[j + 8] = p.r + 0.17 * q;
        A[j + 9] = p.g + 0.163 * q;
        A[j + 10] = p.b + 0.157 * q;
        A[j + 7] = p.em;
        vis *= 1 - 0.45 * q;
      } else {
        A[j + 8] = p.r;
        A[j + 9] = p.g;
        A[j + 10] = p.b;
        A[j + 7] = p.em;
      }
      if (Z) A[j + 7] += 2 * ((p.h * 97) | 0); // tirage de la particule, au-dessus de sa part lumineuse
      A[j + 11] = (kp < 1 && !p.one && al < 1 ? 1 - Math.pow(1 - al, pow) : al) * vis;
      if (Z) Z[j / 12] = far;
      j += 12;
    }
    L.length = n;
    this.n = j / 12;
    CAM.cov += cov;
    this.area = ar * 4; // surface dessinée, en cases carrées
    if (this.o.cap) {
      // plafond de remplissage : au-delà, toutes les nappes du lot rapetissent ensemble, en douceur, au lieu de s'empiler
      const raw = this.area / (sc * sc),
        lim = this.o.cap * 200,
        to = raw > lim ? Math.sqrt(lim / raw) : 1;
      this.sc = to < sc ? Math.max(to, sc - dt * 8) : sc + (to - sc) * Math.min(1, dt * 2.5);
    }
    if (Z) return;
    this.g.instanceCount = this.n;
    this.mesh.visible = n > 0;
    if (j) {
      this.a.clearUpdateRanges();
      this.a.addUpdateRange(0, j);
      this.a.needsUpdate = true;
    }
  }
}

/**
 * Fumées, terre et feu réunis dans un seul dessin, trié du plus loin au plus proche : une explosion est sale parce que la fumée passe devant et
 * derrière les flammes, et un corps projeté n'est voilé que par ce qui est vraiment devant lui. Chaque particule se fond aussi dans le relief au
 * lieu d'être coupée net par lui : la hauteur du sol de la carte est lue dans une petite image (voir ground).
 */
const CASIERS = 1024,
  casier = new Uint32Array(CASIERS + 1);
export class Pool {
  /** L : lots de particules, chacun avec sa planche (au plus 7) */
  constructor(L) {
    this.L = L;
    const max = L.reduce((n, b) => n + b.max, 0),
      g = (this.g = octo()),
      vec = f => L.map(b => new THREE.Vector4(...f(b, b.o)));
    L.forEach((b, i) => (b.slot = i));
    this.a = lace(g, ['iA', 'iB', 'iC'], max);
    g.instanceCount = 0;
    const U = {
        // colonnes, rangées, part utile, avance vers la caméra
        p0: { value: vec((b, o) => [b.cols, b.rows, o.crop || 1, o.near || 0.35]) },
        // rayon utile de l'image : au départ, gagné à chaque case, au plus ; arrondi (1) : les coins, vides, ne sont pas dessinés
        p4: { value: vec((b, o) => [...(o.ray || [o.crop || 1, 0]), o.crop || 1, o.rond ? 1 : 0]) },
        // suie : trous noirs que la fumée ouvre dans les flammes
        p3: { value: L.map(b => b.o.soot || 0) },
        // pied, éclairé par l'ambiance, en boucle, lumière ajoutée
        p1: { value: vec((b, o) => [o.foot || 0, o.lit ? 1 : 0, o.loop ? 1 : 0, o.add ? 1 : 0]) },
        // fondu dans le sol : part de la taille, au plus (cases) ; usure des bords ; déformation
        p2: { value: vec((b, o) => [...(o.soft || [0.3, 0.3]), o.wear || 0, o.warp || 0]) },
        li: LIT,
        noi: { value: noiseTexture() },
        hm: { value: null },
        hb: { value: new THREE.Vector4(0, 0, 1, 1) }
      },
      N = L.length;
    for (let i = 0; i < N; i++) U['t' + i] = { value: L[i].tex };
    this.U = U;
    // numéros de case et de planche : constants sur l'image, mais passés en valeurs interpolées et arrondis dans le nuanceur ; une valeur figée
    // (qualificatif « flat ») oblige Safari à récrire les indices par un calcul à part et à couper la passe en deux à chaque image
    const S = L.map((b, i) => `${i ? 'else ' : ''}${i < N - 1 ? `if ( vI < ${i}.5 ) ` : ''}c = texture2D( t${i}, u );`).join(' ');
    this.m = new THREE.ShaderMaterial({
      uniforms: U,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendEquation: THREE.AddEquation,
      vertexShader: `attribute vec4 iA,iB,iC; uniform vec4 p0[${N}], p1[${N}], p2[${N}], p4[${N}]; uniform float p3[${N}]; uniform vec3 li;
        varying vec4 vU; varying vec3 vW; varying vec4 vC, vN, vP, vE;
        void main(){ float s = iA.w, r = iB.x, k = iB.z, f0 = iB.y, id = floor( f0 / ${ETAGE}. ); f0 -= id * ${ETAGE}.; int I = int( id + .5 ); float sd = floor( iB.w * .5 ), em = iB.w - 2. * sd; sd /= 97.; vec4 a0 = p0[I], a1 = p1[I], a2 = p2[I];
          float fl = step( 4096., f0 ); f0 -= 4096. * fl; vec4 a4 = p4[I]; vec2 po = a4.w > .5 ? position.xy : sign( position.xy ), q = po * min( a4.z, a4.x + a4.y * ( f0 + 1. ) ), uv0 = q * .5 + .5; uv0.x = mix( uv0.x, 1. - uv0.x, fl );
          float c = cos( r ), n = sin( r ); vec4 mv; mat2 M = mat2( c, n, -n, c ); vec3 X = vec3( viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0] ), Y = vec3( viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1] );
          if ( k > .5 && k < 1.5 ) { q = M * q; mv = viewMatrix * vec4( iA.xyz + vec3( q.x, 0., q.y ) * s, 1. ); a0.w = 0.; }
          else if ( k > 9.5 ) { vec2 w = M * vec2( po.x * .5 * ( k - 10. ), po.y * .5 + .5 - a1.x ) * s; mv = viewMatrix * vec4( iA.xyz + X * w.x + normalize( vec3( 0., .66, 0. ) + .34 * Y ) * w.y, 1. ); }
          else { if ( k < 0. ) q.x *= -k; q = M * q; mv = viewMatrix * vec4( iA.xyz, 1. ); mv.xy += q * s * vec2( 1., k > 1.5 ? k - 1. : 1. ); }
          mv.xyz *= max( .3, 1. + s * a0.w / mv.z );
          gl_Position = projectionMatrix * mv; vW = cameraPosition + X * mv.x + Y * mv.y + vec3( viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2] ) * mv.z;
          float f = floor( f0 ), e = a1.z > .5 ? mod( f + 1., a0.x * a0.y ) : min( f + 1., a0.x * a0.y - 1. );
          vN = vec4( mod( f, a0.x ), floor( f / a0.x ), mod( e, a0.x ), floor( e / a0.x ) ); vP = vec4( a0.xy, f0 - f, a1.w + 2. * step( .001, a1.x ) ); vU = vec4( uv0.x, 1. - uv0.y, p3[I], id );
          vE = vec4( clamp( s * a2.x, .03, a2.y ), a2.z, a2.w, sd );
          vC = vec4( iC.rgb * mix( vec3( 1. ), mix( li, vec3( 1. ), em ), a1.y ), iC.a ); }`,
      fragmentShader: `uniform sampler2D ${L.map((b, i) => 't' + i).join(', ')}, noi, hm; uniform vec4 hb;
        varying vec4 vU; varying vec3 vW; varying vec4 vC, vN, vP, vE;
        float vI; vec4 look( vec2 u ) { vec4 c; ${S} return c; }
        void main(){ vec2 u = vU.xy; float al = vC.a, er = 0., so = vU.z, mo = floor( vP.w + .5 ); vI = floor( vU.w + .5 ); vec4 N = floor( vN + .5 ); vec2 G = floor( vP.xy + .5 );
          if ( vE.y > .25 ) { // gerbes : silhouette tordue et rongée, différente à chaque coup
            float up = 1. - u.y, d = vE.w * 6.28; vec4 n = texture2D( noi, vec2( u.x * .55 + vE.w * 3.7, u.y * .8 + vE.w * 1.9 ) );
            u.x = clamp( u.x + vE.z * up * ( sin( up * 5. + d * 3. ) * .5 + ( n.r - .5 ) * 1.6 ), .004, .996 ); u.y = clamp( u.y + vE.z * .5 * ( n.g - .5 ) * smoothstep( .04, .3, up ), .004, .996 );
            er = vE.y * ( texture2D( noi, u * vec2( 1.1, 1.7 ) + vE.w * 7. ).b * .62 + n.a * .38 );
            if ( vE.y > .9 ) { d = fract( ( N.x + N.y * G.x ) / 16. ); er += d * d * up * 1.5; } } // la terre retombe : la cime s'efface avant le pied
          else if ( vE.y > .001 ) { vec4 n = texture2D( noi, u * .62 + vE.w * vec2( 3.7, 5.3 ) ); u = clamp( u + vE.z * ( n.rg - .5 ), .004, .996 ); er = n.b; } // fumée effilochée, chacune à sa façon
          vec4 c = look( ( N.xy + u ) / G ); if ( vP.z > .01 ) c = mix( c, look( ( N.zw + u ) / G ), vP.z ); if ( vE.y > .25 ) c.a = smoothstep( er * .5, er * .5 + .62, c.a ); else if ( vE.y > .001 ) c.a *= .3 + .95 * smoothstep( .32, .66, er );
          if ( so > .001 ) { float n = texture2D( noi, u * 1.9 + vE.w * 5. ).r * .62 + texture2D( noi, u * 4.6 - vE.w * 3. ).g * .38, t = ( N.x + N.y * G.x ) / ( G.x * G.y );
            // le feu qui faiblit ou s'effile rougit, il ne verdit pas ; la fumée garde sa teinte
            c.gb *= mix( vec2( 1. ), mix( vec2( .5, .26 ), vec2( .87, .68 ), smoothstep( .25, 1., c.a ) ) * ( vec2( .66, .45 ) + vec2( .34, .55 ) * smoothstep( .22, .9, c.r ) ), smoothstep( .03, .16, c.r ) );
            c.rgb = mix( c.rgb * ( .72 + .62 * n ), vec3( .05, .043, .038 ) * ( .5 + 1.2 * n ) + t * t * n * vec3( .24, .215, .19 ), so * ( 1. - smoothstep( .3, .6, n - t * .55 ) ) ); c.a *= 1. - t * t * ( 1. - smoothstep( .3, .66, n ) ); } // puis la suie grisonne et se troue
          vec2 g = ( vW.xz - hb.xy ) * hb.zw; vec2 b = abs( g - .5 ); if ( max( b.x, b.y ) < .5 ) al *= smoothstep( 0., vE.x, vW.y - texture2D( hm, g ).r );
          if ( mo < 1.5 ) { b = min( u, 1. - u ); al *= smoothstep( .025, .1, min( b.x, b.y ) ); } // bords de case
          float a = c.a * al; if ( a < .002 ) discard; gl_FragColor = vec4( c.rgb * vC.rgb * a, a * ( 1. - mod( mo, 2. ) ) ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }
  /** range les particules de tous les lots par éloignement (tri par casiers : une passe pour compter, une pour écrire) */
  update() {
    const L = this.L,
      B = casier,
      O = this.a.array;
    let n = 0,
      z0 = 1e9,
      z1 = -1e9;
    for (const b of L) {
      n += b.n;
      const Z = b.z;
      for (let i = 0; i < b.n; i++) {
        const z = Z[i];
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
    }
    this.g.instanceCount = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    const k = (CASIERS - 1) / Math.max(1e-3, z1 - z0);
    B.fill(0);
    for (const b of L) for (let i = 0, Z = b.z; i < b.n; i++) B[1 + (((z1 - Z[i]) * k) | 0)]++;
    for (let i = 1; i <= CASIERS; i++) B[i] += B[i - 1];
    for (const b of L) {
      const A = b.a.array,
        Z = b.z;
      for (let i = 0, j = 0; i < b.n; i++) {
        let o = B[((z1 - Z[i]) * k) | 0]++ * 12;
        for (const e = j + 12; j < e;) O[o++] = A[j++];
      }
    }
    this.a.clearUpdateRanges();
    this.a.addUpdateRange(0, n * 12);
    this.a.needsUpdate = true;
  }
  /** relief sous les fumées : image de la hauteur du sol, 6 points par case, un peu au-delà de la carte ; null la retire */
  ground(h) {
    if (this.U.hm.value) this.U.hm.value.dispose();
    this.U.hm.value = null;
    const x0 = -4,
      z0 = -4,
      W = 19,
      H = 27,
      k = h ? 6 : 1 / W,
      w = Math.round(W * k),
      l = Math.max(1, Math.round(H * k)),
      D = new Uint16Array(w * l);
    for (let j = 0; j < l; j++)
      for (let i = 0; i < w; i++) D[j * w + i] = THREE.DataUtils.toHalfFloat(h ? h(x0 + (i + 0.5) / k, z0 + (j + 0.5) / k) : -9);
    const t = new THREE.DataTexture(D, w, l, THREE.RedFormat, THREE.HalfFloatType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    this.U.hm.value = t;
    this.U.hb.value.set(x0, z0, 1 / W, 1 / H);
  }
  dispose() {
    this.g.dispose();
    this.m.dispose();
    if (this.U.hm.value) this.U.hm.value.dispose();
  }
}

/** anneau d'instances écrites une seule fois à leur naissance, puis animées par le nuanceur */
class Ring {
  constructor(max, names, mat, order) {
    this.max = max;
    this.i = 0;
    this.t = 0;
    this.end = 0;
    this.lo = max;
    this.hi = -1;
    const g = (this.g = quad());
    this.A = lace(g, names, max); // quatre attributs : 16 nombres par instance
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    this.mesh.visible = false;
  }
  /** réserve une case ; life : durée de vie pour savoir quand le lot redevient invisible */
  slot(life) {
    const i = this.i;
    this.i = (i + 1) % this.max;
    if (i < this.lo) this.lo = i;
    if (i > this.hi) this.hi = i;
    if (this.g.instanceCount < this.max) this.g.instanceCount = Math.max(this.g.instanceCount, i + 1);
    this.end = Math.max(this.end, this.t + life);
    return i * 16;
  }
  update(dt) {
    this.t += dt;
    const on = this.t < this.end;
    this.mesh.visible = on;
    if (!on && this.hi < 0) {
      if (this.t > 600) this.reset(); // l'horloge garde sa précision en simple flottant
      return;
    }
    this.mesh.material.uniforms.T.value = this.t;
    if (this.hi >= 0) {
      const a = this.A;
      // les plages s'accumulent tant qu'aucune image n'est dessinée ; three les efface après l'envoi
      if (a.updateRanges.length > 40) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, this.max * 16);
      } else a.addUpdateRange(this.lo * 16, (this.hi - this.lo + 1) * 16);
      a.needsUpdate = true;
      this.lo = this.max;
      this.hi = -1;
    }
  }
  reset() {
    this.i = 0;
    this.t = this.end = 0;
    this.g.instanceCount = 0;
    this.lo = this.max;
    this.hi = -1;
    this.mesh.visible = false;
  }
}
/** étincelles (additif) ou mottes et éclats (opaque) : trajectoire balistique calculée dans le nuanceur, filé selon la vitesse */
class Motes extends Ring {
  constructor(max, solid) {
    super(
      max,
      ['iP', 'iV', 'iK', 'iC'],
      new THREE.ShaderMaterial({
        uniforms: { T: { value: 0 }, px: PX, li: LIT },
        transparent: true,
        depthWrite: false,
        blending: solid ? THREE.NormalBlending : THREE.AdditiveBlending,
        vertexShader: `attribute vec4 iP,iV,iK,iC; uniform float T,px; uniform vec3 li; varying vec2 u; varying vec4 vC; varying float vS;
        void main(){ float t = T - iP.w, L = iV.w; if ( t < 0. || t >= L ) { gl_Position = vec4( 2., 2., 2., 1. ); return; }
          float d = max( iK.z, .02 ), e = exp( -d * t ), h = ( 1. - e ) / d, f = t / L; vec3 p = iP.xyz + iV.xyz * h, v = iV.xyz * e; p.y -= iK.w * ( t - h ) / d; v.y -= iK.w * h;
          float s = iK.x, gy = iC.w + s * .5, low = step( p.y, gy ); p.y = max( p.y, gy ); v *= 1. - .92 * low; u = position.xy;
          vec4 a = viewMatrix * vec4( p, 1. );
          ${
            solid
              ? `s *= 1. - smoothstep( .8, 1., f ); s = max( s, px * -a.z * .55 ); vS = fract( iV.x * 7.31 + iV.z * 11.7 + iP.x * 91.7 ); float r = vS * 40. + t * ( 6. + 9. * fract( vS * 13. ) ) * ( 1. - low ), c = cos( r ), n = sin( r ); a.xy += mat2( c, n, -n, c ) * ( position.xy * vec2( 1., .72 ) ) * s; a.z += s; vC = vec4( iC.rgb * li, 1. - smoothstep( .85, 1., f ) );`
              : `s = max( s * ( 1. - f * .7 ), px * -a.z * .6 ); vec4 b = viewMatrix * vec4( p - v * iK.y, 1. ); vec2 q = a.xy - b.xy; float l = max( length( q ), 1e-4 ); q /= l; vec4 m = mix( b, a, position.x * .5 + .5 ); m.xy += vec2( -q.y, q.x ) * position.y * s + q * position.x * s; m.z += .06; a = m; float k = 1. - f; vC = vec4( iC.rgb * vec3( .72, mix( .2, .62, k * k ), mix( .03, .5, k * k * k ) ) * ( .2 + .8 * k ), 1. ); vS = 0.;`
          }
          gl_Position = projectionMatrix * a; }`,
        fragmentShader: solid
          ? `varying vec2 u; varying vec4 vC; varying float vS; void main(){ // caillou : cinq pans tirés au sort, chacun avec son ombre
          float m = 0., w = 0.; for ( int i = 0; i < 5; i++ ) { float k = float( i ), a = 1.2566 * ( k + .55 * fract( vS * ( 7. + 5.3 * k ) ) ), d = dot( u, vec2( cos( a ), sin( a ) ) ) / ( .5 + .42 * fract( vS * ( 13. + 9.7 * k ) ) ); if ( d > m ) { m = d; w = k; } }
          if ( m > 1. ) discard; gl_FragColor = vec4( vC.rgb * ( .42 + .6 * fract( w * .618 + vS * 5. ) + .12 * u.y ), vC.a ); }`
          : `varying vec2 u; varying vec4 vC; void main(){ float e = max( 0., 1. - abs( u.y ) ), l = smoothstep( -1., .7, u.x ) * ( 1. - smoothstep( .8, 1., u.x ) ); float c = e * sqrt( e ), h = e * e * e * e; gl_FragColor = vec4( ( vC.rgb * c + vC.rgb * vC.rgb * h * .07 ) * l, 1. ); }`
      }),
      solid ? 5.6 : 7 // les mottes passent devant le feu et la poussière
    );
  }
  /** size : demi-largeur ; st : filé (s de trajet) ; gy : hauteur du sol */
  put(x, y, z, vx, vy, vz, life, size, r, g, b, grav = 9, drag = 0.8, st = 0.03, gy = 0, wait = 0) {
    const j = this.slot(life + wait),
      A = this.A.array;
    A[j] = x;
    A[j + 1] = y;
    A[j + 2] = z;
    A[j + 3] = this.t + wait;
    A[j + 4] = vx;
    A[j + 5] = vy;
    A[j + 6] = vz;
    A[j + 7] = life;
    A[j + 8] = size;
    A[j + 9] = st;
    A[j + 10] = drag;
    A[j + 11] = grav;
    A[j + 12] = r;
    A[j + 13] = g;
    A[j + 14] = b;
    A[j + 15] = gy;
  }
}
/**
 * Projectiles secondaires : éclats fumants et mottes enflammées lancés en cloche, chacun suivi de sa traînée. Tout l'arc est calculé par la carte
 * graphique à partir d'une seule fiche écrite à la naissance : trajectoire, chute au sol, fumée qui s'épaissit, se décale au vent et se dissipe.
 */
class Arcs extends Ring {
  constructor(max) {
    super(
      max,
      ['iP', 'iV', 'iK', 'iC'],
      new THREE.ShaderMaterial({
        uniforms: { T: { value: 0 }, px: PX, li: LIT, wind: { value: new THREE.Vector2(0.07, 0.03) } },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        // iP : départ et date ; iV : vitesse et date du choc au sol ; iK : grosseur, durée de la fumée, pesanteur, chaleur ; iC : couleur, opacité
        vertexShader: `attribute vec4 iP,iV,iK,iC; uniform float T,px; uniform vec2 wind; uniform vec3 li; varying vec4 vC; varying vec3 vQ; varying float vH;
        vec3 at( float t ) { return iP.xyz + iV.xyz * t - vec3( 0., .5 * iK.z * t * t, 0. ); }
        void main(){ float now = T - iP.w, L = iV.w, D = iK.y; if ( now < 0. || now > L + D ) { gl_Position = vec4( 2., 2., 2., 1. ); return; }
          float hd = min( now, L ), tl = max( 0., now - D ), u = position.x, te = mix( hd, min( tl, hd ), u ), age = now - te, f = clamp( age / D, 0., 1. );
          vec3 p = at( te ), v = iV.xyz - vec3( 0., iK.z * te, 0. ); p += vec3( wind.x, .10, wind.y ) * age * ( .4 + f );
          vec4 a = viewMatrix * vec4( p, 1. ); vec2 d = ( viewMatrix * vec4( v, 0. ) ).xy; d /= max( length( d ), 1e-4 );
          float w = iK.x * ( .5 + 5.4 * pow( f, .55 ) ); w *= .3 + .7 * smoothstep( 0., .16, te ); w = max( w, px * -a.z * .8 ); a.xy += vec2( -d.y, d.x ) * position.y * w; a.z += .1;
          vH = iK.w * exp( -age * 60. - now * 2.6 ) * step( now, L ); vQ = vec3( te * length( iV.xyz ) / ( iK.x * 21. ), position.y, fract( iP.x * 7.3 + iP.z * 3.1 ) * 40. );
          vC = vec4( iC.rgb * li, iC.a * ( 1. - f ) * ( 1. - .55 * f ) * smoothstep( 0., .06, u + .04 ) * ( .25 + .75 * smoothstep( 0., .12, te ) ) ); gl_Position = projectionMatrix * a; }`,
        fragmentShader: `varying vec4 vC; varying vec3 vQ; varying float vH; void main(){ float x = vQ.x + vQ.z, n = sin( x * 1.7 + vQ.y * 1.3 ) * .5 + sin( x * 3.9 - vQ.y * 2.1 + 1.7 ) * .3 + sin( x * 8.3 ) * .2, e = 1. - abs( vQ.y + n * .42 ) - .12 * abs( sin( x * 13.7 + vQ.y * 5. ) ), a = vC.a * smoothstep( 0., .75, e ) * ( .7 + .5 * n );
          gl_FragColor = vec4( vC.rgb * a * ( .85 + .3 * n - .15 * vQ.y ) + vec3( 2.6, .92, .2 ) * vH * smoothstep( .2, 1., e ), a ); }`
      }),
      5.5
    );
    // ruban de 11 tronçons : x = 0 en tête, 1 en queue ; y = bord
    const N = 11,
      p = new Float32Array((N + 1) * 6),
      ix = [];
    for (let i = 0; i <= N; i++) {
      p.set([i / N, -1, 0, i / N, 1, 0], i * 6);
      if (i < N) ix.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2);
    }
    this.g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.g.setIndex(ix);
  }
  /** s : grosseur ; D : durée de la fumée ; c : gris ou couleur ; renvoie la date du choc au sol (s) */
  put(x, y, z, vx, vy, vz, s, gy, D = 1.1, grav = 7.5, hot = 1, c = 0.13, a = 0.75, wait = 0) {
    grav = Math.max(grav, vy * 1.25); // rien ne vole plus de 1,6 s : ce qui part très fort retombe plus vite
    const h = Math.max(0, y - gy),
      L = (vy + Math.sqrt(Math.max(0, vy * vy + 2 * grav * h))) / grav;
    D = Math.min(D * 0.7, Math.max(0.3, RESTE - L - wait)); // la traînée d'un éclat qui vole longtemps s'efface derrière lui
    const j = this.slot(L + D + wait),
      A = this.A.array;
    A[j] = x;
    A[j + 1] = y;
    A[j + 2] = z;
    A[j + 3] = this.t + wait;
    A[j + 4] = vx;
    A[j + 5] = vy;
    A[j + 6] = vz;
    A[j + 7] = L;
    A[j + 8] = s;
    A[j + 9] = D;
    A[j + 10] = grav;
    A[j + 11] = hot;
    const g = c.length === undefined; // gris de fumée, ou couleur de terre
    A[j + 12] = g ? c : c[0];
    A[j + 13] = g ? c * 0.95 : c[1];
    A[j + 14] = g ? c * 0.9 : c[2];
    A[j + 15] = a;
    return L;
  }
}
/** traçantes : un segment lumineux qui file de A vers B, calculé dans le nuanceur */
class Tracers extends Ring {
  constructor(max) {
    super(
      max,
      ['iA', 'iB', 'iC', 'iD'],
      new THREE.ShaderMaterial({
        uniforms: { T: { value: 0 }, px: PX },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `attribute vec4 iA,iB,iC,iD; uniform float T,px; varying vec2 u; varying vec3 vC;
        void main(){ float t = T - iB.w, D = distance( iA.xyz, iB.xyz ), h = t * iC.w, q0 = max( 0., h - iD.x ), q1 = min( D, h ); if ( t < 0. || q0 >= D || D < .01 ) { gl_Position = vec4( 2., 2., 2., 1. ); return; }
          vec3 d3 = ( iB.xyz - iA.xyz ) / D; float g = iD.z; vec3 p0 = iA.xyz + d3 * q0, p1 = iA.xyz + d3 * q1; p0.y -= g * q0 * q0; p1.y -= g * q1 * q1;
          vec4 a = viewMatrix * vec4( p0, 1. ), b = viewMatrix * vec4( p1, 1. ); vec2 d = b.xy - a.xy; float l = max( length( d ), 1e-4 ); d /= l; vec4 p = mix( a, b, position.x * .5 + .5 ); float w = max( iA.w, px * -p.z * iD.y );
          p.xy += vec2( -d.y, d.x ) * position.y * w + d * position.x * w * .7; p.z += .05; u = position.xy; vC = iC.rgb * mix( 1., max( 0., 1. - h / D ), iD.w ); gl_Position = projectionMatrix * p; }`,
        fragmentShader: `varying vec2 u; varying vec3 vC; void main(){ float s = max( 0., u.x * .5 + .5 ), e = max( 0., 1. - abs( u.y ) ); float l = pow( s, 1.4 ) * ( 1. - smoothstep( .93, 1., s ) ); float c = e * e, h = pow( e, 5. ) * smoothstep( .15, .9, s ); gl_FragColor = vec4( ( vC * c + vec3( h ) * dot( vC, vec3( .33 ) ) * .9 ) * l, 1. ); }`
      }),
      7
    );
  }
  /** pix : largeur minimale en points d'écran ; drop : chute balistique ; fade : 1 = s'éteint en route */
  put(ax, ay, az, bx, by, bz, w, r, g, b, speed, seg, wait = 0, pix = 1.1, drop = 0, fade = 0) {
    const L = Math.hypot(bx - ax, by - ay, bz - az),
      j = this.slot((L + seg) / speed + wait),
      A = this.A.array;
    A[j] = ax;
    A[j + 1] = ay;
    A[j + 2] = az;
    A[j + 3] = w;
    A[j + 4] = bx;
    A[j + 5] = by;
    A[j + 6] = bz;
    A[j + 7] = this.t + wait;
    A[j + 8] = r;
    A[j + 9] = g;
    A[j + 10] = b;
    A[j + 11] = speed;
    A[j + 12] = seg;
    A[j + 13] = pix;
    A[j + 14] = drop;
    A[j + 15] = fade;
  }
}
/** segments face caméra (lasers, rail, éclairs) ; vapor : traînées de vapeur opaques au lieu de lumière */
class Lines {
  constructor(max, vapor) {
    this.max = max;
    this.L = [];
    this.im = [];
    const g = (this.g = quad());
    this.a = lace(g, ['iA', 'iB', 'iC'], max);
    g.instanceCount = 0;
    const m = new THREE.ShaderMaterial({
      uniforms: { li: LIT, px: PX },
      transparent: true,
      depthWrite: false,
      blending: vapor ? THREE.NormalBlending : THREE.AdditiveBlending,
      vertexShader: `attribute vec4 iA,iB,iC; uniform vec3 li; uniform float px; varying vec2 u; varying vec4 vC; varying float vL; void main(){ vec4 a = viewMatrix * vec4( iA.xyz, 1. ), b = viewMatrix * vec4( iB.xyz, 1. ); vec2 d = b.xy - a.xy; float l = max( length( d ), 1e-4 ); d /= l; vec2 n = vec2( -d.y, d.x ); u = position.xy; vec4 p = mix( a, b, position.x * .5 + .5 ); float w = max( iA.w, px * -p.z * .8 ); p.xy += n * position.y * w + d * position.x * w * .6; p.z += .05; vL = l / w; vC = ${vapor ? 'vec4( iC.rgb * li, iC.a )' : 'iC'}; gl_Position = projectionMatrix * p; }`,
      fragmentShader: vapor
        ? `varying vec2 u; varying vec4 vC; varying float vL; void main(){ float x = u.x * vL * .5, n = sin( x * .55 + vL ) * .5 + sin( x * 1.27 + 2.1 ) * .3 + sin( x * 2.9 ) * .2; float e = 1. - abs( u.y + n * .22 ); gl_FragColor = vec4( vC.rgb, vC.a * smoothstep( 0., .75, e ) * ( .8 + .25 * n ) * ( 1. - smoothstep( .94, 1., abs( u.x ) ) ) ); }`
        : `varying vec2 u; varying vec4 vC; void main(){ float e = max( 0., 1. - abs( u.y ) ); float c = pow( e, 1.6 ), h = pow( e, 7. ); gl_FragColor = vec4( vC.rgb * c + vec3( h ) * dot( vC.rgb, vec3( .33 ) ) * 1.4, 1. ) * vC.a * ( 1. - smoothstep( .85, 1., abs( u.x ) ) ); }`
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = vapor ? 5 : 7;
  }
  add(l) {
    l.t = 0;
    if (this.L.length < this.max * 0.8) this.L.push(l);
    else this.L[faint(this.L)] = l;
    return l;
  }
  now(l) {
    this.im.push(l);
  } // valable une seule image
  put(l, w, a) {
    if (this.n >= this.max) return;
    const j = this.n++ * 12,
      A = this.a.array;
    A[j] = l.ax;
    A[j + 1] = l.ay;
    A[j + 2] = l.az;
    A[j + 3] = w;
    A[j + 4] = l.bx;
    A[j + 5] = l.by;
    A[j + 6] = l.bz;
    A[j + 8] = l.r;
    A[j + 9] = l.g;
    A[j + 10] = l.b;
    A[j + 11] = a;
  }
  update(dt) {
    this.n = 0;
    const L = this.L;
    let n = 0;
    for (let i = 0; i < L.length; i++) {
      const l = L[i];
      l.t += dt;
      const f = l.t / l.life;
      if (f >= 1) continue;
      L[n++] = l;
      const a = (l.a ?? 1) * (1 - f) * (1 - f);
      l.q = a * l.w * (Math.abs(l.bx - l.ax) + Math.abs(l.by - l.ay) + Math.abs(l.bz - l.az));
      if (l.t >= 0) this.put(l, l.w * (1 + f * (l.grow || 0)), a);
    }
    L.length = n;
    for (const l of this.im) this.put(l, l.w, l.a ?? 1);
    this.im.length = 0;
    this.g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    this.a.clearUpdateRanges();
    this.a.addUpdateRange(0, this.n * 12);
    this.a.needsUpdate = true;
  }
}
/** traces au sol (brûlures, cratères) ; couchées sur la pente ; life : [durée pleine, durée du fondu] en secondes ; tint : teinte du sol ;
 * lum, voile : clarté et opacité de l'image */
export class Decals {
  constructor(tex, max, height, [lum, voile] = [0.5, 1], life = [30, 15], tint = [1, 1, 1], relief = null) {
    this.max = max;
    this.i = 0;
    this.h = height;
    this.life = life;
    this.seule = false; // vrai : jamais deux traces l'une sur l'autre
    this.rot = null; // cap imposé (à peu près) quand l'image porte sa propre lumière
    const g = (this.g = quad());
    if (relief) {
      // nappe quadrillée : la trace épouse talus et bords de route au lieu d'y être coupée droit
      const N = 5,
        P = new Float32Array((N + 1) * (N + 1) * 3),
        ix = [];
      for (let j = 0, k = 0; j <= N; j++)
        for (let i = 0; i <= N; i++, k += 3) {
          P[k] = (i / N) * 2 - 1;
          P[k + 1] = (j / N) * 2 - 1;
          if (i < N && j < N) {
            const a = j * (N + 1) + i;
            ix.push(a, a + 1, a + N + 2, a, a + N + 2, a + N + 1);
          }
        }
      g.setAttribute('position', new THREE.BufferAttribute(P, 3));
      g.setIndex(ix);
    }
    this.a = at(g, 'iA', max, 4);
    this.b = at(g, 'iB', max, 4);
    this.c = at(g, 'iC', max, 2);
    g.instanceCount = 0;
    this.t = 0;
    const m = new THREE.ShaderMaterial({
      uniforms: {
        t: { value: tex },
        // l'effacement se calcule dans le nuanceur : rien à renvoyer à la puce tant qu'aucune trace ne naît
        T: { value: 0 },
        vie: { value: new THREE.Vector2(...life) },
        li: LIT,
        so: { value: new THREE.Vector3(...tint) },
        hm: relief ? relief.hm : { value: null },
        hb: relief ? relief.hb : { value: null }
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: `attribute vec4 iA,iB; attribute vec2 iC; uniform sampler2D hm; uniform vec4 hb; uniform float T; uniform vec2 vie; varying vec2 u; varying float a;
        void main(){ a = ${voile.toFixed(2)} * iB.z * min( 1., 1. - ( T - iB.w - vie.x ) / vie.y ); if ( a < .004 ) { gl_Position = vec4( 2., 2., 2., 1. ); u = vec2( 0. ); return; }
        float c = cos( iB.x ), s = sin( iB.x ); vec2 q = mat2( c, s, -s, c ) * position.xy * iA.w; u = ( position.xy * .5 + .5 + vec2( mod( iB.y, 2. ), floor( iB.y / 2. ) ) ) * .5; float y = iA.y + dot( q, iC );
        ${
          relief
            ? 'vec2 g = ( iA.xz + q - hb.xy ) * hb.zw; if ( max( abs( g.x - .5 ), abs( g.y - .5 ) ) < .5 ) { float h = texture2D( hm, g ).r; if ( abs( h - y ) < .4 ) y = h + .012 * iA.w; }'
            : ''
        }
        gl_Position = projectionMatrix * viewMatrix * vec4( iA.x + q.x, y + .025, iA.z + q.y, 1. ); }`,
      fragmentShader: `uniform sampler2D t; uniform vec3 li, so; varying vec2 u; varying float a; void main(){ vec4 c = texture2D( t, u ); gl_FragColor = vec4( c.rgb * li * so * ${lum.toFixed(2)}, c.a * a ); }`
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  dispose() {
    this.g.dispose();
    this.mesh.material.dispose();
  }
  /** opacité de la trace i à cet instant */
  vif(i) {
    const j = i * 4 + 2,
      B = this.b.array;
    return B[j] * Math.max(0, Math.min(1, 1 - (this.t - B[j + 1] - this.life[0]) / this.life[1]));
  }
  /**
   * Une trace de même taille ou plus grande est-elle déjà là ? Le sol n'est ni creusé ni noirci deux fois au même endroit : elle dure un peu plus ;
   * à demi effacée, elle reprend toute sa force sous la boule de feu, qui la cache.
   */
  near(x, z, s) {
    const A = this.a.array,
      B = this.b.array,
      n = this.g.instanceCount;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const dx = A[j] - x,
        dz = A[j + 2] - z,
        r = Math.max(s, A[j + 3]) * 0.62;
      if (A[j + 3] > s * 0.7 && dx * dx + dz * dz < r * r && this.vif(i) > 0) {
        B[j + 3] = Math.max(B[j + 3] + (this.t - B[j + 3]) / 2, this.t - this.life[0]);
        this.end = Math.max(this.end, B[j + 3] + this.life[0] + this.life[1]);
        this.b.needsUpdate = true;
        return true;
      }
    }
    return false;
  }
  add(x, z, s, a = 0.85) {
    if ((this.no && this.no(x, z)) || (this.seule && this.near(x, z, s))) return;
    const i = this.i++ % this.max,
      j = i * 4,
      q = Math.max(0.08, s * 0.6),
      sl = v => Math.max(-0.9, Math.min(0.9, v));
    this.a.array.set([x, this.h(x, z), z, s], j);
    this.b.array.set([this.rot === null ? Math.random() * 6.28 : this.rot + R(-0.55, 0.55), Math.floor(Math.random() * 4), a, this.t], j);
    this.c.array[i * 2] = sl((this.h(x + q, z) - this.h(x - q, z)) / (2 * q));
    this.c.array[i * 2 + 1] = sl((this.h(x, z + q) - this.h(x, z - q)) / (2 * q));
    this.end = this.t + this.life[0] + this.life[1];
    this.g.instanceCount = Math.min(this.i, this.max);
    this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true;
  }
  update(dt) {
    if (!this.g.instanceCount) return;
    this.t += dt;
    if (this.t > this.end) this.t = this.i = this.g.instanceCount = 0; // tout est effacé
    this.mesh.material.uniforms.T.value = this.t;
  }
}

/** la flaque d'un lance-flammes est-elle encore sous le jet ? mêmes cotes que la simulation (World, s.kind 'flame'), à un rayon de flaque près */
const brule = ({ x, z, s, src: t }) => {
  const dx = x - t.x,
    dz = z - t.z,
    a = Math.abs(Math.atan2(dx, dz) - t.yaw) % TAU;
  return t.active && Math.hypot(dx, dz) < t.s.range + s && Math.min(a, TAU - a) < t.s.arc + 0.15;
};

const DUST = [0.42, 0.36, 0.28];
export class FX {
  constructor(k = 1) {
    this.k = k;
    this.k0 = k; // qualité pour laquelle les réserves sont construites ; k, lui, varie pendant la partie
    this.group = new THREE.Group();
    this.h = () => 0;
    this.water = null; // (x, z) => vrai sur l'eau, posé par la scène
    this.deck = null; // de même sur le tablier d'un pont : du bois et de la fumée, ni terre ni cratère
    this.lava = null; // de même sur la lave : ni cratère ni suie, la gerbe est en fusion
    this.ems = []; // sources durables : flaques de feu, arbres qui s'embrasent
    this.sun = null; // ombre des gerbes au sol : { a cap, l allongement, k force }, posé par la scène
    this.busy = 0; // explosions récentes (somme des hauteurs, décroît) : chaque coup d'une salve apporte moins de fumée
    this.fill = 0; // couches transparentes en moyenne sur la carte : c'est ce qui coûte sur téléphone
    this.load01 = 0; // encombrement (0 à 1) : ce qui est secondaire s'allège quand tout tire
    this.tok = 0; // impacts de balles encore autorisés
    this.blaze = 0; // éclairs récents (décroît en 0,2 s) : chaque nouvel éclair s'efface d'autant
    this.px = 0.0008; // taille d'un point d'écran à distance 1
    this.wx = 0.07; // vent (cases par seconde)
    this.wz = 0.03;
    this.dustC = DUST; // poussière telle qu'on la voit (assombrie la nuit), pour les lots de particules non éclairés
    this.soil = DUST; // couleur propre du sol, pour les lots éclairés par ambient()
    this.earth = DUST; // ce qu'un obus arrache dessous : la même terre, brune et sombre sous la neige
  }
  async load() {
    const T = {};
    await Promise.all(
      ['explosion', 'blast', 'burst', 'plume', 'column', 'wave', 'smoke', 'fire', 'muzzle', 'glow', 'shock', 'scorch', 'crater'].map(async n => {
        T[n] = await loadTex(`assets/fx/${n}.webp`, true);
      })
    );
    this.build(T);
  }
  /** lots de particules, à partir des planches T */
  build(T) {
    this.T = T;
    const B = (n, c, r, m, o) => {
      const b = new Batch(T[n], c, r, Math.ceil(m * (o.keep ? 1 : this.k0)), o);
      if (b.mesh) this.group.add(b.mesh);
      return b;
    };
    this.wave = B('wave', 2, 1, 40, { order: 3, near: 0.1, keep: 1, lit: 1, cap: 1.9 });
    this.shd = B('plume', 8, 4, 40, { order: 2.6, foot: 0.05, keep: 1, mix: 1, shade: 1, cap: 1 });
    this.shockB = B('shock', 1, 1, 48, { add: 1, order: 3, keep: 1 });
    this.gglow = B('glow', 1, 1, 150, { add: 1, order: 3, keep: 1, crop: 0.9, cap: 1.1 });
    // nuages triés ensemble : fumée, terre, feu
    const cloud = { pool: 1, mix: 1 };
    this.smoke = B('smoke', 8, 8, 1100, {
      ...cloud,
      near: 0.7,
      lit: 1,
      rush: 1,
      crop: 0.93,
      ray: [0.62, 0.0135],
      rond: 1,
      cap: 2.4,
      soft: [0.45, 0.34],
      wear: 0.2,
      warp: 0.3
    });
    this.imp = B('burst', 8, 4, 120, { ...cloud, near: 0.45, keep: 1, lit: 1, soft: [0.1, 0.04] });
    this.fire = B('fire', 8, 8, 420, { ...cloud, add: 1, near: 0.6, soft: [0.25, 0.09] });
    this.expl = B('explosion', 8, 8, 110, {
      ...cloud,
      near: 0.9,
      keep: 1,
      vif: 1,
      ray: [0.36, 0.042],
      soft: [0.35, 0.4],
      wear: 0.3,
      warp: 0.07,
      soot: 0.8
    });
    this.blast = B('blast', 8, 4, 110, {
      ...cloud,
      near: 0.75,
      keep: 1,
      vif: 1,
      ray: [0.6, 0.055],
      soft: [0.3, 0.3],
      wear: 0.3,
      warp: 0.09,
      soot: 0.8
    });
    this.plm = B('plume', 8, 4, 70, { ...cloud, near: 0.16, foot: 0.05, keep: 1, lit: 1, cap: 2.6, soft: [0.06, 0.16], wear: 1, warp: 0.11 });
    this.col = B('column', 8, 4, 16, { ...cloud, near: 0.2, foot: 0.045, keep: 1, lit: 1, loop: 1, soft: [0.12, 0.4] });
    this.nue = new Pool([this.smoke, this.imp, this.fire, this.expl, this.blast, this.plm, this.col]);
    this.group.add(this.nue.mesh);
    this.muz = B('muzzle', 4, 4, 180, { add: 1, order: 7, near: 1, keep: 1 });
    this.glow = B('glow', 1, 1, 280, { add: 1, order: 8, near: 1, keep: 1, crop: 0.9 });
    this.bat = [
      this.wave,
      this.shd,
      this.shockB,
      this.gglow,
      this.smoke,
      this.col,
      this.imp,
      this.fire,
      this.expl,
      this.blast,
      this.plm,
      this.muz,
      this.glow
    ];
    this.clods = new Motes(Math.ceil(900 * this.k0), true);
    this.motes = new Motes(Math.ceil(2600 * this.k0), false);
    this.arcs = new Arcs(Math.ceil(260 * this.k0));
    this.arcs.mesh.material.uniforms.wind.value.set(this.wx, this.wz);
    this.tr = new Tracers(1500);
    this.vap = new Lines(120, true);
    this.lines = new Lines(420);
    this.gpu = [this.clods, this.motes, this.arcs, this.tr];
    for (const q of [this.clods, this.motes, this.arcs, this.tr, this.vap, this.lines]) this.group.add(q.mesh);
    // forme d'origine des étincelles, conservée pour les autres modules : F.spark.add({x,y,z,vx,vy,vz,life,s0,r,g,b,grav,drag})
    this.spark = {
      L: [],
      add: p =>
        this.motes.put(
          p.x,
          p.y,
          p.z,
          p.vx || 0,
          p.vy || 0,
          p.vz || 0,
          p.life || 1,
          (p.s0 || 0.03) * 0.5,
          p.r ?? 1,
          p.g ?? 1,
          p.b ?? 1,
          p.grav || 0,
          p.drag || 0,
          0.03,
          p.gy ?? 0,
          p.wait || 0
        )
    };
  }
  /** caméra de l'image à venir : orientation des particules et largeur minimale des traits ; hpx = hauteur de l'écran en points, foc = distance du point regardé (0 = vue d'ensemble) */
  view(cam, hpx, foc = 0) {
    CAM.foc = foc;
    const m = cam.matrixWorld.elements;
    CAM.rx = m[0];
    CAM.ry = m[1];
    CAM.rz = m[2];
    CAM.ux = m[4];
    CAM.uy = m[5];
    CAM.uz = m[6];
    CAM.dx = -m[8];
    CAM.dy = -m[9];
    CAM.dz = -m[10];
    const cut = Math.abs(m[12] - CAM.x) + Math.abs(m[13] - CAM.y) + Math.abs(m[14] - CAM.z) > 2.5; // changement de plan
    CAM.x = m[12];
    CAM.y = m[13];
    CAM.z = m[14];
    CAM.fx = cam.projectionMatrix.elements[0];
    CAM.fy = cam.projectionMatrix.elements[5];
    // trop de nappes à l'écran : on éclaircit les fumées, et les plus grandes s'effacent plus tôt ; tout revient en douceur
    const c = CAM.cov / (VOILE * Math.max(0.4, Math.min(1, this.k))),
      v = cut || this.cut ? 1 : 0.25; // au changement de plan, tout de suite
    if (c > 1) {
      CAM.kp = Math.max(0.18, CAM.kp * (1 - (1 - 1 / c) * v));
      CAM.nk = Math.max(0.5, CAM.nk * (1 - (1 - 1 / Math.sqrt(c)) * v));
    } else {
      const w = Math.max(0, 0.9 - c) * 0.06;
      CAM.kp += ((foc ? 1 : LOIN) - CAM.kp) * w;
      CAM.nk += (1 - CAM.nk) * w;
    }
    this.cut = cut;
    CAM.cov = 0;
    this.px = PX.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(200, hpx);
  }
  /** lumière reçue par les fumées et la terre (1 en plein jour, sombre la nuit) */
  ambient(r, g, b) {
    LIT.value.setRGB(r, g, b);
  }
  /** traces au sol de la carte : brûlures et cratères ; null les retire */
  ground(h) {
    for (const d of this.marks || []) {
      this.group.remove(d.mesh);
      d.dispose();
    }
    this.marks = [];
    this.dec = this.cra = null;
    if (this.nue) this.nue.ground(h);
    if (!h) return;
    this.h = h;
    const d = this.soil,
      snow = d[2] >= d[0];
    this.earth = snow ? [0.3, 0.25, 0.2] : d;
    // la terre mise à nu garde un fond sombre, même sous la neige ou dans le sable
    const s = this.soil,
      t = [(s[0] * 0.3 + 0.1) / 0.235, (s[1] * 0.3 + 0.08) / 0.175, (s[2] * 0.3 + 0.06) / 0.118];
    // une suie brune et une terre retournée, pas du noir : cent couches l'une sur l'autre tendent vers ces teintes et s'y arrêtent, la route reste lisible
    this.dec = new Decals(this.T.scorch, Math.ceil(150 * this.k0), h, [3, 0.7], TRACE, undefined, this.nue.U);
    this.cra = new Decals(this.T.crater, Math.ceil(120 * this.k0), h, [1.15, 0.65], TRACE, t, this.nue.U);
    this.dec.seule = this.cra.seule = true; // chaque couche de plus se paie sur toute la zone de combat, et ne fait que noircir
    if (this.sun) this.cra.rot = this.sun.c;
    this.dec.no = this.cra.no = (x, z) => !!this.lava && this.lava(x, z);
    this.marks.push(this.dec, this.cra);
    this.group.add(this.dec.mesh, this.cra.mesh);
  }
  /** libère la mémoire graphique (changement de qualité) */
  dispose() {
    for (const b of [...this.bat, ...this.gpu, this.vap, this.lines]) {
      if (!b.g) continue;
      b.g.dispose();
      b.mesh.material.dispose();
    }
    this.ground(null);
    this.nue.dispose();
    for (const n in this.T) this.T[n].dispose();
  }
  clear() {
    for (const b of this.bat) {
      b.L.length = 0;
      b.update(0);
    }
    this.nue.update();
    for (const r of this.gpu) r.reset();
    for (const l of [this.vap, this.lines]) {
      l.L.length = 0;
      l.update(0);
    }
    this.ems.length = 0;
    this.tok = this.blaze = this.load01 = this.busy = this.fill = 0;
  }
  update(dt) {
    this.tok = Math.min(26 * this.k, this.tok + dt * 120 * this.k);
    this.blaze *= Math.exp(-dt * 5);
    this.busy *= Math.exp(-dt * 0.9);
    let ar = 0;
    for (const b of this.bat) if (b.L.length) ar += b.area || 0;
    this.fill = ar / 200;
    const full = Math.min(1, Math.max(this.smoke.L.length / this.smoke.max, this.fire.L.length / this.fire.max, this.fill / 3.4));
    this.load01 += (full - this.load01) * Math.min(1, dt * 4);
    if (dt > 0) {
      this.stepEms(dt);
      const wx = this.wx * dt,
        wz = this.wz * dt;
      for (const p of this.smoke.L) {
        p.x += wx;
        p.z += wz;
      }
    }
    for (const b of this.bat) b.update(dt);
    this.nue.update();
    for (const r of this.gpu) r.update(dt);
    this.vap.update(dt);
    this.lines.update(dt);
    for (const d of this.marks || []) d.update(dt);
  }
  /** densité de ce qui est secondaire : qualité choisie et encombrement */
  dens() {
    return this.k * (1 - 0.6 * this.load01);
  }
  R(a, b) {
    return a + Math.random() * (b - a);
  }

  // ------------------------------------------------ débris fumants, flaques de feu
  /** éclat incandescent en cloche, suivi d'une traînée de fumée noire ; il soulève un peu de terre en retombant */
  shard(x, y, z, vx, vy, vz, s, gy) {
    const t = this.arcs.put(x, y, z, vx, vy, vz, s, gy, R(0.7, 1.3), 7.5, R(0.7, 1), 0.12, 0.7);
    if (t < 1.2 && Math.random() < 0.4 * this.dens()) this.dirt(x + vx * t, z + vz * t, 0.13, 0, t);
  }
  /**
   * Flaque de feu au sol, de rayon r ; se confond avec une flaque voisine déjà allumée. Celle d'une explosion s'éteint d'elle-même (voir FEU). Celle
   * d'un lance-flammes, src, vit T secondes au plus et seulement là où la simulation brûle encore : jet ouvert, place dans son cône.
   */
  pool(x, z, r, T, src = null) {
    if (!src) T = Math.min(T, FEU);
    let n = 0;
    for (const e of this.ems) {
      if (e.haut) continue;
      if (e.src === src && Math.hypot(e.x - x, e.z - z) < Math.max(0.22, e.s * 0.7)) {
        e.T = Math.max(e.T, e.t + T * 0.8);
        e.s = Math.min(0.55, Math.max(e.s, r) + 0.01);
        return e;
      }
      n++;
    }
    if (n > 22) return null;
    const e = { x, y: this.h(x, z), z, s: r, haut: 0, dx: 0, dz: 0, t: 0, T, src, a: 0, b: 0 };
    this.ems.push(e);
    if (this.dec && Math.random() < 0.6) this.dec.add(x, z, r * 1.5, 0.75);
    return e;
  }
  /** tour vendue : ce que son jet avait laissé au sol s'éteint avec elle */
  eteins(src) {
    for (const e of this.ems) if (e.src === src) e.T = Math.min(e.T, e.t + 0.3);
  }
  /** arbre, bâtiment qui s'embrase d'un coup : flammes de rayon r le long du tronc qui part de (x,y,z), éteintes avant deux secondes */
  torche(x, y, z, r, h, dx = 0, dz = 0) {
    let n = 0;
    for (const e of this.ems) if (e.haut) n++;
    if (n < 8) this.ems.push({ x, y, z, s: r, haut: h, dx, dz, t: 0, T: FEU, src: null, a: 0, b: 0 });
  }
  stepEms(dt) {
    const L = this.ems,
      q = this.dens();
    let n = 0;
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      e.t += dt;
      if (e.src && !brule(e)) {
        e.src = null;
        e.T = Math.min(e.T, e.t + 0.3);
      }
      const reste = e.T - e.t;
      if (reste <= 0) continue;
      L[n++] = e;
      const f = e.t / e.T,
        k = e.src ? Math.min(1, reste * 2.5) : f < 0.15 ? 1 : Math.min(1, (1 - (f - 0.15) / 0.85) * 1.6);
      e.a += dt * (9 + 26 * e.s) * q * k * (e.haut ? 2.2 : e.src ? 0.4 : 1); // sous un jet, les flaques s'additionnent : peu de flammes chacune
      while (e.a > 1) {
        e.a--;
        const a = R(0, TAU),
          r = Math.sqrt(Math.random()) * e.s,
          u = Math.random();
        // au sol, des flammes basses, à mi-hauteur d'homme : ce qui marche dedans reste visible
        this.flame(
          e.x + e.dx * u + Math.cos(a) * r,
          e.y + e.haut * u,
          e.z + e.dz * u + Math.sin(a) * r,
          (e.haut ? R(0.14, 0.3) * (0.7 + e.s) : R(0.09, 0.17) * (0.8 + e.s)) * (0.55 + 0.45 * k),
          0,
          R(0.15, 0.4),
          0,
          Math.min(R(0.35, 0.6), reste + 0.15)
        );
      }
      e.b += dt * 7;
      if (e.b > 1) {
        e.b = 0;
        const l = e.src ? k * 0.35 : k;
        this.gglow.add({
          x: e.x + e.dx / 2,
          y: e.y + 0.05,
          z: e.z + e.dz / 2,
          k: 1,
          s0: e.s * 3.1,
          life: 0.26,
          r: 0.95 * l,
          g: 0.36 * l,
          b: 0.08 * l,
          fin: 0.35,
          fout: 0.65
        });
        if (reste > 0.5 && Math.random() < (e.src ? 0.2 : 0.55) * q)
          this.puff(
            e.x + e.dx / 2 + R(-0.5, 0.5) * e.s,
            e.y + e.haut * 0.6 + 0.3,
            e.z + e.dz / 2 + R(-0.5, 0.5) * e.s,
            0.3 + e.s * 0.6,
            0.09,
            0.36 * k,
            1.2,
            0.85
          );
      }
    }
    L.length = n;
  }

  // ------------------------------------------------ étincelles et mottes
  /** gerbe d'étincelles autour d'une direction ; w : ouverture (0 = trait, 1 = demi-sphère) */
  sparks(n, x, y, z, dx, dy, dz, w, v0, v1, life, size, c = EMBER, grav = 9, st = 0.03, gy = this.h(x, z)) {
    for (let i = 0; i < n; i++) {
      const v = R(v0, v1),
        a = R(0, TAU),
        q = Math.sqrt(Math.random()) * w,
        ux = Math.cos(a) * q,
        uy = R(-1, 1) * q,
        uz = Math.sin(a) * q;
      this.motes.put(
        x,
        y,
        z,
        (dx + ux) * v,
        (dy + uy) * v,
        (dz + uz) * v,
        life * R(0.5, 1.15),
        size * R(0.42, 0.9),
        c[0],
        c[1],
        c[2],
        grav,
        1.1,
        st,
        gy
      );
    }
  }
  /** mottes de terre, cailloux et éclats qui retombent */
  clod(n, x, z, s, v, c = this.earth, y = this.h(x, z), wait = 0) {
    for (let i = 0; i < n; i++) {
      const a = R(0, TAU),
        e = R(0.45, 1.45),
        q = v * R(0.35, 1),
        l = R(0.3, 0.75);
      this.clods.put(
        x,
        y + 0.04,
        z,
        Math.cos(a) * Math.cos(e) * q,
        Math.sin(e) * q * 1.15,
        Math.sin(a) * Math.cos(e) * q,
        R(0.9, 1.7),
        s * R(0.45, 1.25),
        c[0] * l,
        c[1] * l,
        c[2] * l,
        7.5,
        0.35,
        0,
        y,
        wait
      );
    }
  }

  // ------------------------------------------------ recettes
  /**
   * Éclair de détonation : une à deux images blanches, puis plus rien que le feu. Il grandit moins vite que la charge et s'efface quand les coups
   * s'enchaînent : l'écran n'est jamais noyé de blanc. Renvoie la force retenue (0 à 1).
   */
  blink(x, y, z, s) {
    const q = 1 / (1 + this.blaze),
      e = s < 0.8 ? s * 1.05 : 0.84 + (s - 0.8) * 0.42;
    this.blaze = Math.min(4, this.blaze + 0.15 + s * 0.75);
    this.muz.add({
      x,
      y,
      z,
      s0: e * 0.62 * (0.65 + 0.35 * q),
      s1: e * 0.46,
      life: 0.035,
      f0: 12 + ((Math.random() * 4) | 0),
      rot: R(0, 6),
      r: 3.2 * q,
      g: 2.7 * q,
      b: 2.1 * q,
      fout: 0.7
    });
    this.glow.add({ x, y: y + 0.08 * s, z, s0: e * 1.05, s1: e * 0.7, life: 0.07, r: 1.9 * q, g: 1.35 * q, b: 0.8 * q, fout: 0.95 });
    return q;
  }
  /** souffle : front de poussière déchiqueté au ras du sol ; flat = faux : brève onde pâle dans l'air */
  shock(x, y, z, s, life = 0.32, a = 0.5, c = null, flat = true) {
    if (!flat) {
      this.wave.add({ x, y, z, f0: 1, s0: s * 0.25, s1: s * 0.62, life: life * 0.6, r: 1, g: 1, b: 1, a: a * 0.22, fout: 1, rot: R(0, 6) });
      return;
    }
    const d = this.soil;
    this.wave.add({
      x,
      y,
      z,
      k: 1,
      s0: s * 0.16,
      s1: s * 0.74,
      life: life * 1.15,
      r: c ? c[0] : d[0] * 1.5,
      g: c ? c[1] : d[1] * 1.5,
      b: c ? c[2] : d[2] * 1.5,
      a: a * 0.6,
      fout: 0.85,
      rot: R(0, 6)
    });
  }
  /** souffle d'un frein de bouche : bouffée pâle, à peine une image ou deux, perpendiculaire au tir */
  hoop(x, y, z, dx, dy, dz, s, life = 0.16, a = 0.5, c = [0.95, 0.88, 0.76], wait = 0) {
    const sx = dx * CAM.rx + dy * CAM.ry + dz * CAM.rz,
      sy = dx * CAM.ux + dy * CAM.uy + dz * CAM.uz,
      n = Math.max(0.2, Math.sqrt(Math.max(0, 1 - sx * sx - sy * sy)));
    this.wave.add({
      wait,
      x,
      y,
      z,
      k: -n,
      rot: Math.atan2(sy, sx),
      s0: s * 0.25,
      s1: s * 0.9,
      life: life * 0.8,
      r: c[0],
      g: c[1],
      b: c[2],
      a: a * 0.32,
      fout: 1
    });
  }
  /** poussière chassée au ras du sol tout autour d'un souffle */
  ring(x, z, s, n = 12, c = this.soil, a = 0.42) {
    n = Math.round(n * this.dens() * 0.8);
    const y = this.h(x, z) + 0.07,
      o = R(0, TAU);
    for (let i = 0; i < n; i++) {
      const q = o + ((i + R(-0.35, 0.35)) / n) * TAU,
        v = s * R(2.2, 4.4);
      this.smoke.add({
        x: x + Math.cos(q) * s * 0.18,
        y,
        z: z + Math.sin(q) * s * 0.18,
        vx: Math.cos(q) * v,
        vy: R(0.05, 0.28),
        vz: Math.sin(q) * v,
        drag: 4.2,
        life: R(0.7, 1.4),
        s0: s * 0.17,
        s1: s * R(0.4, 0.68),
        rot: R(0, 6),
        vr: R(-0.7, 0.7),
        r: c[0] * 1.1,
        g: c[1] * 1.1,
        b: c[2] * 1.1,
        a: a * 0.8,
        f0: R(12, 22),
        f1: 60,
        fin: 0.1,
        fout: 0.9
      });
    }
  }
  /** quelques bouffées sombres et brèves au ras du sol, r : étendue */
  puffs(x, z, r, n, c, y = this.h(x, z)) {
    for (let i = 0; i < n; i++) this.puff(x + R(-0.5, 0.5) * r, y + R(0.1, 0.5) * r, z + R(-0.5, 0.5) * r, r * R(1.2, 1.9), c, 0.55, R(1, 1.7), 0.5);
  }
  /**
   * Colonne de fumée dressée, d'un seul tenant : pied en (x,y,z), H cases de haut, T secondes, couchée par le vent. Elle signale l'impact et se déchire
   * aussitôt : passé RESTE, on voit la route au travers. o.wait : retard sur le coup
   */
  stack(x, y, z, H, T, c = 0.1, a = 0.8, o = {}) {
    // au plus deux colonnes au-dessus de la carte : la plus avancée se dissipe pour laisser la place, la mêlée reste visible
    const L = this.col.L;
    let n = 0;
    for (const p of L) if (!p.go) n++;
    H *= 0.72;
    T = Math.min(T * 0.36, RESTE - (o.wait || 0));
    a *= 0.8;
    if (n >= 2) {
      let b = null;
      for (const p of L) if (!p.go && p.t > 0 && (!b || p.q < b.q)) b = p;
      if (b) {
        const l = b.t + 0.5;
        if (l < b.life * (1 - b.fout)) {
          b.life = l;
          b.fout = 0.5 / l;
        }
        b.go = true;
      }
    }
    const m = this.wx * CAM.rx + this.wz * CAM.rz < 0;
    return this.col.add({
      x,
      y,
      z,
      k: 10.62 + R(-0.04, 0.06),
      s0: H * (o.s0 ?? 0.45),
      s1: H,
      life: T,
      rot: R(-0.05, 0.05),
      r: c * 0.62,
      g: c * 0.59,
      b: c * 0.56,
      // noire à la source, elle s'éclaircit et s'effiloche : au bout de quelques secondes on voit au travers
      r1: c * 0.35 + 0.17,
      g1: c * 0.34 + 0.165,
      b1: c * 0.33 + 0.16,
      ce: Math.max(0.8, T / 7),
      a,
      f0: R(0, 32),
      lp: R(7.5, 9.5),
      fl: m,
      fin: o.fin ?? Math.min(0.3, 1.1 / T),
      fout: o.fout ?? 0.8,
      wait: o.wait || 0
    });
  }
  /** colonne de fumée d'un départ ou d'une grosse explosion ; s : grosseur (1 = char), T : durée de la source (s), c : noirceur */
  column(x, y, z, s, T = 2.4, c = 0.1) {
    this.stack(x, y, z, 1.2 + s * 2.1, 3 + T * 2.2, c, c > 0.4 ? 0.6 : 0.82);
  }
  /**
   * Gerbe de terre dressée ; h : hauteur (cases) ; tall : geyser étroit, sinon couronne ; dk : part de suie ; lean : inclinaison (rad, écran).
   * Largeur, hauteur, penchant, teinte et image de départ sont tirés au sort, et le lot trié en ronge les bords : aucune ne ressemble à la précédente.
   */
  geyser(x, z, h, tall = false, dk = 0, wait = 0, c = this.earth, lean = R(-0.16, 0.16), wide = 1, shade = true) {
    // terre fraîche : bien plus sombre que le sol sec, sinon la gerbe se confond avec lui
    const k = R(0.66, 1.02) * (1 - 0.6 * dk),
      cr = (c[0] * 0.52 + 0.055) * k,
      cg = (c[1] * 0.5 + 0.047) * k,
      cb = (c[2] * 0.48 + 0.04) * k,
      y = this.h(x, z) - 0.02,
      r = (tall ? 0.6 : 0.8) * wide * R(0.82, 1.28),
      f0 = (tall ? 16 : 0) + R(0, 1.6),
      fl = Math.random() < 0.5,
      o = {
        wait,
        x,
        y,
        z,
        k: 10 + r,
        s0: h * 0.9,
        s1: h * R(1, 1.16),
        life: (0.42 + 0.3 * Math.sqrt(h)) * R(0.85, 1.15),
        rot: lean,
        em: 0.3, // de nuit, la boule de feu éclaire la terre qu'elle soulève
        f0,
        f1: tall ? 31 : 15,
        fe: 0.8,
        fl,
        r: cr,
        g: cg,
        b: cb,
        r1: cr * 1.6,
        g1: cg * 1.6,
        b1: cb * 1.62,
        ce: 1.3,
        a: 0.92,
        fout: 0.55
      };
    this.plm.add(o);
    const S = this.sun;
    if (shade && h > 1.4 && S && S.k > 0.02)
      this.shd.add({ ...o, y: y + 0.07, k: 20 + r, rot: S.a, em: S.l, r1: undefined, r: 0, g: 0, b: 0, a: S.k });
  }
  /**
   * Jets de terre : des paquets de mottes lancés en faisceau, chacun traînant sa poussière. Ce sont eux qui donnent à un impact sa silhouette
   * hérissée, différente à chaque coup, vue de n'importe quel côté. n : nombre, h : hauteur (cases), open : ouverture du cône (0,3 serré à 1 large).
   */
  jets(x, z, h, n, c = this.earth, open = 0.6, wait = 0, y = this.h(x, z), last = 1) {
    const o = R(0, TAU),
      rt = Math.sqrt(h);
    for (let i = 0; i < n; i++) {
      const a = o + i * 2.4 + R(-0.6, 0.6),
        e = open * (i % 3 ? R(0.05, 0.7) : R(0.6, 1.4)),
        v = Math.sqrt(15 * h * R(0.16, 1.1)) * (1 - 0.28 * e),
        l = R(0.3, 0.56);
      TERRE[0] = c[0] * l + 0.02;
      TERRE[1] = c[1] * l * 0.96 + 0.016;
      TERRE[2] = c[2] * l * 0.92 + 0.013;
      this.arcs.put(
        x + Math.cos(a) * 0.05 * h,
        y + 0.03,
        z + Math.sin(a) * 0.05 * h,
        Math.cos(a) * v * e,
        v,
        Math.sin(a) * v * e,
        R(0.009, 0.021) * (0.45 + 0.55 * Math.min(2.2, rt)),
        y,
        R(0.32, 0.62) * (0.7 + 0.3 * rt) * last,
        7.5,
        0,
        TERRE,
        0.86,
        wait + R(0, 0.035)
      );
    }
  }
  /**
   * Explosion au sol d'un obus ou d'une bombe : tout découle de h, hauteur de la gerbe de terre en cases (voir POWER).
   * Éclair bref, boule de feu courte et sale, gerbe, front de poussière, pierres, éclats fumants, puis fumée qui dérive, cratère et brûlure.
   * o : fire (part du feu, 1), col (durée de la colonne de fumée, abrégée par stack ; 0 = aucune), nodec, wait, lean, c (couleur du sol),
   * bare (sans souffle au sol : giant fait le sien)
   */
  burst(x, z, h, o = {}) {
    if (this.water && this.water(x, z)) {
      this.gglow.add({ x, y: 0.05, z, k: 1, s0: h * 0.7, life: 0.16, r: 0.8, g: 0.55, b: 0.3, fout: 0.95 });
      return this.splash(x, z, 0.32 + h * 0.36);
    }
    const gy = this.h(x, z),
      c = o.c || this.soil,
      deck = !!this.deck && this.deck(x, z),
      e = this.lava && this.lava(x, z) ? MOLTEN : deck ? BOIS : o.c || this.earth, // ce qui est projeté : terre, roche en fusion, ou planches d'un pont
      w = o.wait || 0,
      big = h > 1.7,
      q = big ? Math.max(this.dens(), 0.6 * this.k) : this.dens(),
      tame = 1 / (1 + this.busy * 0.045), // salves et tapis de bombes : chaque coup de plus apporte moins de fumée
      f = (big ? 0.32 : 0.3) * Math.pow(h, 0.9) * Math.sqrt(o.fire ?? 1),
      rt = Math.sqrt(h);
    this.busy = Math.min(60, this.busy + h);
    // éclair
    if (!w) {
      const bk = this.blink(x, gy + 0.16 * h, z, f * 1.25);
      this.gglow.add({
        x,
        y: gy + 0.05,
        z,
        k: 1,
        s0: h * 0.62,
        s1: h * 0.8,
        life: 0.1 + 0.05 * rt,
        r: 0.95,
        g: 0.5,
        b: 0.18,
        a: 0.35 + 0.55 * bk,
        fout: 0.95
      });
    }
    // feu : court, vite mangé par la terre et la fumée
    this.blast.add({
      wait: w,
      x,
      y: gy,
      z,
      up: 0.42,
      s0: f * 0.95,
      s1: f * R(1.35, 1.55),
      life: 0.34 + 0.12 * rt,
      f0: 3,
      f1: 25,
      fe: 0.8,
      rot: R(-0.35, 0.35),
      fl: Math.random() < 0.5,
      r: 1.12,
      g: 0.84,
      b: 0.6,
      r1: 0.9,
      g1: 0.82,
      b1: 0.76,
      a: 0.95,
      fout: 0.5
    });
    // suie brassée avec le feu : elle le mange en un quart de seconde, puis se déchire
    const u = Math.round((big ? 3 + h * 0.7 : h * 1.2) * q * (0.45 + 0.55 * tame));
    for (let i = 0; i < u; i++) {
      const a = R(0, TAU),
        l = R(0.05, 0.12);
      this.smoke.add({
        wait: w + R(0.02, 0.12),
        x: x + Math.cos(a) * 0.09 * h,
        y: gy + R(0.08, 0.3) * h,
        z: z + Math.sin(a) * 0.09 * h,
        vx: Math.cos(a) * R(0.1, 0.45) * rt,
        vy: R(0.5, 1.5) * rt,
        vz: Math.sin(a) * R(0.1, 0.45) * rt,
        drag: 2.2,
        life: R(0.8, 1.4) * (0.6 + 0.3 * rt),
        s0: h * R(0.09, 0.13),
        s1: h * R(0.2, 0.32),
        rot: R(0, 6),
        vr: R(-0.8, 0.8),
        r: l,
        g: l * 0.93,
        b: l * 0.86,
        a: 0.72,
        f0: 4,
        f1: 60,
        fin: 0.08,
        fout: 0.75
      });
    }
    // terre : des jets hérissés, dans une gerbe courte ; pour les gros calibres un second panache plus sombre, décalé et penché autrement
    const lean = o.lean ?? R(-0.2, 0.2);
    if (deck) {
      this.jets(x, z, h * 0.8, Math.round((3 + h) * q), e, 0.9, w, gy);
      this.puffs(x, z, 0.35 * h, 3, 0.2, gy);
    } else {
      this.jets(x, z, h * 1.05, Math.round((big ? 7 + h * 3 : 1.5 + h * 1.5) * q * (0.4 + 0.6 * tame)), e, big ? 0.62 : 0.75, w, gy);
      if (big) {
        this.geyser(x, z, h * R(0.7, 0.95), Math.random() < 0.2, 0.12, w + 0.012, e, lean);
        if (this.fill < 3.2 && this.busy < 22)
          this.geyser(x + R(-0.09, 0.09) * h, z + 0.04, h * R(0.75, 1.12), Math.random() < 0.6, 0.45, w + 0.035, e, R(-0.26, 0.26), R(0.7, 1), false);
      } else this.geyser(x, z, h * R(0.72, 1.05), Math.random() < 0.15, 0.2, w, e, lean, h < 1.15 ? 0.7 : 0.9);
    }
    // souffle au sol et mottes
    if (h > 0.9 && !o.bare) this.shock(x, gy + 0.06, z, h * 1.25, 0.2 + 0.09 * rt, 0.75);
    this.clod(Math.round((3 + h * 7) * q), x, z, Math.min(0.036, 0.011 + 0.0055 * h), 1.2 + 3.5 * rt, e, gy, w);
    if (big) this.clod(Math.round(h * 1.4 * q), x, z, Math.min(0.05, 0.026 + 0.006 * h), 1 + 3.1 * rt, e, gy, w);
    if (h > 1.1) {
      if (!o.bare) this.ring(x, z, h * 0.36, (4 + h * 2.2) * tame, c, 0.4);
      const n = Math.round((h * 1.7 + 0.6) * q);
      for (let i = 0; i < n; i++) {
        const a = R(0, TAU),
          v = R(0.7, 2.3) * rt;
        this.shard(x, gy + 0.12, z, Math.cos(a) * v, R(2, 3.6) * rt, Math.sin(a) * v, R(0.016, 0.028) * (0.6 + 0.3 * Math.min(2, rt)), gy);
      }
    }
    this.sparks(Math.round((2 + h * 3.2) * q), x, gy + 0.1, z, 0, 0.8, 0, 1, 1.4 * rt, 4.4 * rt, 0.5, 0.0045 + 0.001 * h, EMBER, 7, 0.03, gy);
    // poussière en suspension : elle dérive et retombe
    const m = Math.round((big ? 2 + h * 0.9 : h * 1.3) * q * tame);
    for (let i = 0; i < m; i++) {
      const a = R(0, TAU),
        l = R(0.75, 1.15),
        v = R(0.12, 0.42) * h;
      this.smoke.add({
        wait: w + R(0.1, 0.3) * Math.min(1.8, rt),
        x: x + Math.cos(a) * 0.1 * h,
        y: gy + R(0.1, 0.42) * h,
        z: z + Math.sin(a) * 0.1 * h,
        vx: Math.cos(a) * v,
        vy: R(0.05, 0.3) * rt,
        vz: Math.sin(a) * v,
        drag: 1.5,
        life: R(1.1, 1.9) * (0.6 + 0.3 * Math.min(1.8, rt)),
        s0: h * R(0.13, 0.19),
        s1: h * R(0.3, 0.44),
        rot: R(0, 6),
        vr: R(-0.3, 0.3),
        r: c[0] * l * 0.42,
        g: c[1] * l * 0.42,
        b: c[2] * l * 0.43,
        r1: c[0] * l * 0.8,
        g1: c[1] * l * 0.8,
        b1: c[2] * l * 0.8,
        ce: 2,
        a: 0.46,
        f0: 0,
        f1: 60,
        fin: 0.12,
        fout: 0.85
      });
    }
    // la fumée monte du cratère
    if (o.col) this.stack(x, gy, z, h * R(0.95, 1.2) + 0.5, o.col, 0.13, 0.72, { wait: w + 0.25, s0: 0.4 });
    if (!o.nodec && !deck) this.scar(x, z, h);
    else if (deck && this.dec) this.dec.add(x, z, 0.3 + 0.12 * h, 0.8);
  }
  /** cratère et brûlure laissés par une gerbe de hauteur h */
  scar(x, z, h) {
    const s = 0.12 + 0.2 * h;
    if (this.cra && h > 0.8 && !this.cra.near(x, z, s)) {
      this.cra.add(x, z, s * R(0.9, 1.15), 0.96);
      this.dec.add(x, z, (0.16 + 0.36 * h) * R(0.9, 1.2), 0.82);
    } else if (this.dec && Math.random() < 0.5) this.dec.add(x, z, (0.16 + 0.36 * h) * R(0.9, 1.2), 0.5);
  }
  /**
   * Boule de feu : véhicule qui explose, carburant, coup en l'air. s : taille (1 = char). o.air : en l'air, sans trace au sol ;
   * o.kind : 'he' (brisant, bref), 'fuel' (boule grasse et noire), sinon tiré au sort ; o.col : durée de la colonne de fumée ; o.nodec : sans cratère ; o.quiet : sans terre
   */
  explosion(x, y, z, s = 1, o = {}) {
    if (o.quiet && o.kind === 'fuel' && !o.air) return this.roll(x, z, s * 1.7, 0, 0, { fires: 0.5, col: 0 }); // aérosol enflammé du thermobarique
    const gy = this.h(x, z),
      q = this.dens(),
      wet = !o.air && this.water && this.water(x, z),
      kind = o.kind || (Math.random() < (s > 0.6 ? 0.55 : 0.3) ? 'fuel' : 'he'),
      fl = Math.random() < 0.5,
      z0 = s * 1.02,
      tame = 1 / (1 + this.busy * 0.045);
    this.busy = Math.min(60, this.busy + s * 1.6);
    if (wet) {
      // sous l'eau : éclair, bouffée de feu vite noyée, puis la gerbe blanche qui prend toute la place
      this.muz.add({
        x,
        y: y + 0.1 * s,
        z,
        s0: z0,
        s1: z0 * 0.8,
        life: 0.05,
        f0: 12 + ((Math.random() * 4) | 0),
        rot: R(0, 6),
        r: 2.4,
        g: 2,
        b: 1.6,
        fout: 0.7
      });
      this.gglow.add({ x, y: Math.max(gy, 0) + 0.05, z, k: 1, s0: z0 * 2, life: 0.2, r: 0.8, g: 0.52, b: 0.26, a: 0.9, fout: 0.95 });
      this.blast.add({ x, y, z, up: 0.42, s0: z0 * 0.7, s1: z0 * 0.9, life: 0.34, f0: 0, f1: 14, fl, r: 1.1, g: 0.85, b: 0.6, fout: 0.6 });
      this.sparks(Math.round(5 * s * q + 2), x, y + 0.1, z, 0, 0.8, 0, 0.9, 1.5, 5, 0.5, 0.01, EMBER, 7, 0.04, gy);
      return this.splash(x, z, s * 1.25);
    }
    const bk = this.blink(x, y + 0.14 * s, z, s * 0.8);
    if (!o.air)
      this.gglow.add({
        x,
        y: gy + 0.05,
        z,
        k: 1,
        s0: z0 * 1.9,
        s1: z0 * 2.3,
        life: 0.24 + 0.1 * s,
        r: 0.95,
        g: 0.44,
        b: 0.13,
        a: 0.4 + 0.45 * bk,
        fout: 0.95
      });
    if (kind === 'he')
      this.blast.add({
        x,
        y,
        z,
        up: 0.42,
        s0: z0 * R(0.85, 1),
        s1: z0 * R(1.35, 1.55),
        life: 0.48 + s * 0.2,
        f0: 3, // les premières images de la planche, presque blanches, sont laissées à l'éclair
        f1: 31,
        fe: 0.85,
        rot: R(-0.3, 0.3),
        fl,
        r: 1.12,
        g: 0.84,
        b: 0.6,
        r1: 0.95,
        g1: 0.88,
        b1: 0.82,
        a: 0.95,
        fout: 0.42
      });
    else {
      // hydrocarbure : la boule monte, roule sur elle-même et noircit
      this.expl.add({
        x,
        y: y + 0.1 * s,
        z,
        vx: 0,
        vy: 0.5 * s,
        vz: 0,
        drag: 1.2,
        up: 0.16,
        s0: z0 * 0.72,
        s1: z0 * 1.3,
        life: 0.68 + s * 0.22,
        f0: 7, // de même, sa boule encore blanche
        f1: 54,
        fe: 0.85,
        rot: R(-0.6, 0.6),
        fl,
        r: 1.1,
        g: 0.86,
        b: 0.6,
        r1: 0.95,
        g1: 0.86,
        b1: 0.8,
        ce: 2,
        fout: 0.3
      });
      this.blast.add({
        wait: 0.02,
        x: x + R(-0.12, 0.12) * s,
        y,
        z: z + 0.06,
        up: 0.42,
        s0: z0 * 0.7,
        s1: z0 * 1.15,
        life: 0.42 + s * 0.15,
        f0: 3,
        f1: 28,
        fl: !fl,
        rot: R(-0.4, 0.4),
        r: 1.05,
        g: 0.76,
        b: 0.5,
        r1: 0.7,
        g1: 0.64,
        b1: 0.6,
        a: 0.95,
        fout: 0.45
      });
    }
    // braises, éclats fumants
    this.sparks(
      Math.round((4 + s * 12) * q),
      x,
      y + 0.12,
      z,
      0,
      0.75,
      0,
      1,
      1.4 * Math.sqrt(s),
      5.4 * Math.sqrt(s),
      0.7,
      0.005 + 0.002 * s,
      EMBER,
      7,
      0.034,
      o.air ? -9 : gy
    );
    if (s > 0.42) {
      const n = Math.round((1.2 + s * 3.4) * q * (0.4 + 0.6 * tame));
      for (let i = 0; i < n; i++) {
        const a = R(0, TAU),
          v = R(0.9, 2.9) * Math.sqrt(s);
        this.shard(x, y + 0.15, z, Math.cos(a) * v, R(2.2, 4.6) * Math.sqrt(s), Math.sin(a) * v, R(0.025, 0.045) * (0.7 + 0.3 * s), gy);
      }
    }
    // fumée noire qui s'attarde
    const m = Math.round((1.5 + s * 2.6) * q * (0.35 + 0.65 * tame));
    for (let i = 0; i < m; i++) {
      const a = R(0, TAU),
        v = R(0.3, 1) * s,
        c = kind === 'fuel' ? R(0.05, 0.1) : R(0.1, 0.17);
      this.smoke.add({
        wait: 0.12,
        x: x + Math.cos(a) * 0.15 * s,
        y: y + R(0.05, 0.4) * s,
        z: z + Math.sin(a) * 0.15 * s,
        vx: Math.cos(a) * v,
        vy: R(0.25, 0.85),
        vz: Math.sin(a) * v,
        drag: 1.6,
        life: R(1.3, 2.4),
        s0: s * R(0.28, 0.42),
        s1: s * R(0.7, 1.1),
        rot: R(0, 6),
        vr: R(-0.5, 0.5),
        r: c,
        g: c * 0.95,
        b: c * 0.9,
        a: 0.58,
        f0: 0,
        f1: 60,
        fin: 0.12,
        fout: 0.65
      });
    }
    if (o.air) return;
    if (!o.quiet) {
      if (s > 0.35) this.shock(x, gy + 0.07, z, z0 * (s > 0.5 ? 2.1 : 1.6), 0.24 + 0.1 * s, 0.6);
      this.dust(x, z, s, Math.round(2.5 * q + 1));
      if (s > 0.5) this.ring(x, z, s, (5 + s * 5) * (0.4 + 0.6 * tame));
      if (kind === 'he' && !(this.deck && this.deck(x, z))) {
        this.geyser(x, z, 0.4 + s * 0.95, Math.random() < 0.15, 0.35, 0, undefined, undefined, 0.9);
        this.jets(x, z, 0.5 + s * 1.2, Math.round((3 + s * 5) * q * (0.4 + 0.6 * tame)), undefined, 0.75, 0, gy);
      }
      this.clod(Math.round((4 + s * 12) * q), x, z, 0.014 + 0.007 * s, 3 * Math.sqrt(s) + 1.2);
    }
    if (!o.nodec) {
      if (this.dec) this.dec.add(x, z, s * R(0.95, 1.3), 0.86);
      if (this.cra && s > 0.45 && !o.quiet && !(this.deck && this.deck(x, z))) this.cra.add(x, z, s * R(0.38, 0.52), 0.92);
    }
    if (s > 0.7 && o.col !== 0) this.stack(x, gy, z, 1.4 + Math.min(1.6, s) * 1.7, 6 + (o.col || 1.5) * 2.2, 0.075, 0.85, { wait: 0.35 });
  }
  /**
   * Très grosse charge (bombe : h ≈ 6 ; missile balistique, Tomahawk : h ≈ 10) : le grand moment, vu de toute la carte.
   * Bulle de condensation, boule de feu qui se retourne, mur de terre, front de poussière qui balaie le terrain, pluie de pierres, voile, colonne brève.
   */
  giant(x, z, h, o = {}) {
    const gy = this.h(x, z),
      q = Math.max(this.dens(), 0.6 * this.k),
      xl = h > 7,
      tame = 1 / (1 + this.busy * 0.03),
      wet = this.water && this.water(x, z);
    // l'air se condense un instant autour du souffle
    this.wave.add({
      x,
      y: gy + 0.1 * h,
      z,
      f0: 1,
      s0: h * 0.16,
      s1: h * (xl ? 0.5 : 0.36),
      life: xl ? 0.17 : 0.11,
      r: 1.15,
      g: 1.17,
      b: 1.2,
      a: (xl ? 0.26 : 0.16) * (0.4 + 0.6 * tame),
      fout: 0.9,
      rot: R(-0.4, 0.4)
    });
    if (wet) this.splash(x, z, 0.4 + h * 0.36);
    else this.burst(x, z, h, { fire: 1, col: 0, nodec: true, bare: true, lean: R(-0.04, 0.04) });
    this.busy = Math.min(60, this.busy + h);
    // boules de feu grasses qui montent dans la gerbe, s'enroulent et noircissent
    const n = xl ? 4 : 2;
    for (let i = 0; i < n; i++)
      this.expl.add({
        wait: 0.03 + i * 0.07,
        x: x + R(-0.09, 0.09) * h,
        y: gy + (0.09 + i * 0.075) * h,
        z: z + R(-0.05, 0.05) * h + 0.05,
        vx: R(-0.03, 0.03) * h,
        vy: (0.34 - i * 0.045) * h,
        vz: 0,
        drag: 1.7,
        up: 0.1,
        s0: h * 0.085,
        s1: h * (0.21 + 0.018 * i),
        life: (xl ? 1.05 : 0.85) + 0.12 * i,
        f0: 7,
        f1: 48, // elle s'éteint encore en feu, sans finir en nuage de suie
        fe: 0.8,
        rot: R(0, 6),
        fl: i & 1,
        r: 1.1,
        g: 0.86,
        b: 0.6,
        r1: 0.92,
        g1: 0.84,
        b1: 0.78,
        ce: 2,
        fout: 0.3
      });
    if (!wet) {
      this.jets(
        x,
        z,
        h * 0.8,
        Math.round((xl ? 30 : 13) * q * (0.4 + 0.6 * tame)),
        this.lava && this.lava(x, z) ? MOLTEN : this.earth,
        0.95,
        0.02,
        gy
      );
      // mur de terre : jets décalés tout autour du point d'impact
      const m = xl ? 5 : 2,
        o0 = R(0, TAU);
      for (let i = 0; i < m; i++) {
        const a = o0 + ((i + R(-0.25, 0.25)) / m) * TAU,
          d = R(0.07, 0.13) * h;
        this.geyser(
          x + Math.cos(a) * d,
          z + Math.sin(a) * d * 0.7,
          h * R(0.5, 0.78),
          i & 1,
          R(0.1, 0.5),
          0.04 + i * 0.018,
          this.lava && this.lava(x, z) ? MOLTEN : this.earth,
          Math.cos(a) * R(0.12, 0.3),
          1,
          false
        );
      }
    }
    // front de poussière qui court au sol, suivi d'un voile bref
    this.shock(x, gy + 0.08, z, h * (xl ? 1.35 : 1.15), xl ? 0.5 : 0.4, 1);
    if (xl) this.shock(x, gy + 0.1, z, h * 0.7, 0.6, 0.8);
    this.ring(x, z, h * (xl ? 0.44 : 0.36), (xl ? 20 : 11) * (0.35 + 0.65 * tame), undefined, 0.5);
    const v = Math.round((xl ? 4 : 2) * q * tame),
      s = this.soil;
    for (let i = 0; i < v; i++) {
      const a = R(0, TAU),
        d = R(0.12, 0.5) * h;
      this.smoke.add({
        big: xl,
        wait: R(0.25, 0.6),
        x: x + Math.cos(a) * d,
        y: gy + R(0.15, 0.6),
        z: z + Math.sin(a) * d,
        vx: Math.cos(a) * R(0.1, 0.4),
        vy: R(0.02, 0.16),
        vz: Math.sin(a) * R(0.1, 0.4),
        drag: 0.6,
        life: R(1.5, 2.4),
        s0: h * R(0.1, 0.16),
        s1: h * R(0.19, 0.27),
        rot: R(0, 6),
        vr: R(-0.15, 0.15),
        r: s[0] * 0.6,
        g: s[1] * 0.6,
        b: s[2] * 0.62,
        a: 0.34,
        f0: 0,
        f1: 60,
        fin: 0.25,
        fout: 0.7
      });
    }
    // éclats fumants jusqu'au bout de l'écran, puis pluie de pierres
    const e = Math.round((xl ? 16 : 6) * q * (0.4 + 0.6 * tame));
    for (let i = 0; i < e; i++) {
      const a = R(0, TAU),
        u = R(1.4, 3.9) * Math.sqrt(h) * 0.72;
      this.arcs.put(
        x,
        gy + 0.2,
        z,
        Math.cos(a) * u,
        R(2.2, 4.1) * Math.sqrt(h),
        Math.sin(a) * u,
        R(0.018, 0.036) * (xl ? 1.2 : 1),
        gy,
        R(0.9, 1.6),
        7.5,
        i % 3 ? 0 : 0.8, // un éclat sur trois rougeoie : les autres ne sont que des traits de fumée
        0.1,
        0.75,
        R(0, 0.06)
      );
    }
    const p = Math.round((xl ? 26 : 9) * q),
      t0 = this.earth;
    for (let i = 0; i < p; i++) {
      const a = R(0, TAU),
        d = Math.sqrt(Math.random()) * h * 0.62,
        px = x + Math.cos(a) * d,
        pz = z + Math.sin(a) * d,
        t = R(0.1, 0.45),
        y = this.h(px, pz);
      this.clods.put(
        px,
        y + 6,
        pz,
        R(-0.4, 0.4),
        -R(2, 4),
        R(-0.4, 0.4),
        1.3,
        R(0.014, 0.042),
        t0[0] * 0.45,
        t0[1] * 0.45,
        t0[2] * 0.45,
        7.5,
        0.15,
        0,
        y,
        t
      );
      if (i % 3 === 0) this.dirt(px, pz, 0.22, 0, t + 0.8);
    }
    // la fumée monte encore quand le feu est mort, puis se déchire
    if (o.col !== 0) this.stack(x, gy, z, h * (xl ? 0.92 : 0.85), o.col ?? (xl ? 14 : 9), 0.09, 0.85, { wait: 0.45, s0: xl ? 0.62 : 0.5 });
    if (xl) {
      for (let i = 0; i < 4; i++) {
        const a = R(0, TAU),
          d = R(0.06, 0.2) * h;
        if (!wet) this.pool(x + Math.cos(a) * d, z + Math.sin(a) * d, R(0.16, 0.3), FEU);
      }
    }
    if (wet || o.nodec) return;
    if (this.cra) this.cra.add(x, z, h * (xl ? 0.215 : 0.2), 1);
    if (this.dec) {
      this.dec.add(x, z, h * (xl ? 0.4 : 0.36), 0.95);
      for (let i = 0; i < (xl ? 4 : 1); i++) this.dec.add(x + R(-0.16, 0.16) * h, z + R(-0.16, 0.16) * h, h * R(0.12, 0.24), 0.8);
    }
  }
  /** nappe de feu roulante (napalm, essence) : elle avance au ras du sol dans le sens (dx,dz), se retourne et s'éteint */
  roll(x, z, r, dx = 0, dz = 0, o = {}) {
    const q = Math.max(0.5 * this.k, this.dens()),
      go = dx || dz,
      dir = go ? Math.atan2(dz, dx) : 0,
      n = Math.round((go ? 5 + r * 4 : 4 + r * 3.8) * q),
      gy = this.h(x, z);
    this.gglow.add({
      x: x + dx * r * 0.7,
      y: gy + 0.05,
      z: z + dz * r * 0.7,
      k: 1,
      s0: r * 1.8,
      s1: r * 2.5,
      life: 0.85,
      r: 0.8,
      g: 0.34,
      b: 0.09,
      fout: 0.8
    });
    for (let i = 0; i < n; i++) {
      // en nappe : la flamme avance, chaque rouleau naît plus loin et plus gros que le précédent
      const p = (i + 0.5) / n,
        a = go ? dir + R(-0.4, 0.4) : i * 2.4 + R(-0.3, 0.3),
        d = go ? r * p * 1.7 : r * 0.62 * Math.sqrt(p) * R(0.8, 1.1),
        v = r * (go ? R(0.5, 1) : R(0.5, 1.2)),
        s = r * (go ? 0.36 + 0.3 * p : R(0.36, 0.56));
      this.expl.add({
        wait: go ? p * 0.34 : R(0, 0.09),
        x: x + Math.cos(a) * d,
        y: gy + s * 0.32,
        z: z + Math.sin(a) * d,
        vx: Math.cos(a) * v,
        vy: R(0.1, 0.45) * r,
        vz: Math.sin(a) * v,
        drag: 2.3,
        up: 0.22,
        s0: s * 0.55,
        s1: s * 1.3,
        life: R(0.7, 1.1) * (0.75 + 0.25 * r),
        f0: R(6, 13),
        f1: 60,
        fe: 0.9,
        rot: R(0, 6),
        vr: R(-0.8, 0.8),
        fl: Math.random() < 0.5,
        r: 1.05,
        g: 0.78,
        b: 0.5,
        r1: 0.8,
        g1: 0.74,
        b1: 0.7,
        ce: 1.6,
        a: 0.95,
        fout: 0.35
      });
    }
    const m = Math.round((o.fires ?? 3 + r * 3) * q);
    for (let i = 0; i < m; i++) {
      const a = go ? dir + R(-0.35, 0.35) : R(0, TAU),
        d = r * R(0.15, go ? 1.8 : 0.95);
      this.pool(x + Math.cos(a) * d, z + Math.sin(a) * d, R(0.14, 0.26) * (0.7 + 0.3 * r), R(0.8, FEU));
    }
    if (r > 0.8 && o.col !== 0) this.stack(x + dx * r * 0.5, gy, z + dz * r * 0.5, 1.5 + r * 1.6, 7 + r * 3, 0.05, 0.85, { wait: 0.4 });
  }
  /** thermobarique : aérosol qui s'embrase d'un coup, souffle aplati, feu qui roule vers l'extérieur */
  thermo(x, z, r) {
    const gy = this.h(x, z);
    this.blink(x, gy + 0.2 * r, z, r * 0.9);
    this.shock(x, gy + 0.3 * r, z, r * 2.4, 0.26, 0.8, null, false);
    this.shock(x, gy + 0.07, z, r * 2.6, 0.34, 0.85);
    this.roll(x, z, r * 0.95, 0, 0, { fires: 1 + r });
    this.ring(x, z, r * 0.9, 10);
  }
  /** gerbe de terre d'un impact au sol ; hi : gerbe haute d'obus, sinon éventail bas */
  impact(x, z, s, c = this.soil, hi = Math.random() < 0.35, wait = 0) {
    const e = s * R(0.9, 1.25);
    this.imp.add({
      wait,
      x,
      y: this.h(x, z) + 0.03,
      z,
      up: 0.72,
      s0: e * (hi ? 1.05 : 0.95),
      s1: e * (hi ? 1.35 : 1.15),
      life: (hi ? 0.85 : 0.62) + 0.25 * Math.min(1.5, s),
      f0: hi ? 0 : 16,
      f1: hi ? 15 : 31,
      fl: Math.random() < 0.5,
      rot: R(-0.12, 0.12),
      r: c[0] * 1.75,
      g: c[1] * 1.72,
      b: c[2] * 1.68,
      a: 0.96,
      fout: 0.3
    });
  }
  /** balle au sol : petite giclée de terre et quelques cailloux */
  dirt(x, z, s = 0.2, n = 2, wait = 0) {
    if (this.water && this.water(x, z)) return this.splash(x, z, s * 0.6);
    this.impact(x, z, s, undefined, Math.random() < 0.5, wait);
    if (n) this.clod(n, x, z, 0.014, 1.6 + s * 2, undefined, undefined, wait);
  }
  dust(x, z, s, n = 4, c = this.soil) {
    for (let i = 0; i < n; i++) {
      const a = R(0, TAU),
        v = R(0.3, 1.1) * s;
      this.smoke.add({
        x,
        y: this.h(x, z) + 0.08,
        z,
        vx: Math.cos(a) * v,
        vy: R(0.1, 0.5),
        vz: Math.sin(a) * v,
        drag: 2.2,
        life: R(0.8, 1.8),
        s0: s * 0.14,
        s1: s * R(0.4, 0.78),
        rot: R(0, 6),
        vr: R(-0.6, 0.6),
        r: c[0],
        g: c[1],
        b: c[2],
        a: 0.42,
        f0: 0,
        f1: 60,
        fout: 0.7
      });
    }
  }
  /** gerbe d'eau : colonne dressée d'écume grise et translucide, couronne basse, gouttes, embruns qui retombent ; s ≈ 0,3 pour une balle, 1,4 pour un 155 */
  splash(x, z, s) {
    const y = Math.max(this.h(x, z) + 0.05, -0.08);
    if (s > 0.45) {
      const n = s > 1 ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const h = s * (i ? R(1.1, 1.6) : 2.5) * (i === 2 ? 0.8 : 1),
          l = R(0.9, 1.05),
          f0 = (i || Math.random() < 0.6 ? 0 : 16) + R(0, 1.5);
        this.plm.add({
          wait: i * 0.04,
          x: x + (i ? R(-0.2, 0.2) * s : 0),
          y,
          z: z + (i ? R(0.02, 0.16) * s : 0),
          k: 10 + (i ? R(0.65, 0.9) : R(0.42, 0.58)),
          s0: h * 0.94,
          s1: h * 1.06,
          life: 0.6 + 0.4 * Math.sqrt(h),
          rot: R(-0.13, 0.13),
          em: 0.25,
          f0,
          f1: f0 < 16 ? 15 : 31,
          fe: 0.8,
          fl: Math.random() < 0.5,
          r: 0.92 * l,
          g: 1.05 * l,
          b: 1.1 * l,
          r1: 1.15 * l,
          g1: 1.24 * l,
          b1: 1.27 * l,
          ce: 1.5,
          a: 0.86,
          fout: 0.5
        });
      }
      // l'eau est déchirée en filets blancs qui retombent
      this.jets(x, z, s * 2.1, Math.round((5 + 8 * s) * this.dens()), [2.1, 2.35, 2.45], 0.5, 0, y, 0.62);
    } else
      this.imp.add({
        x,
        y,
        z,
        up: 0.72,
        s0: s,
        s1: s * 1.8,
        life: 0.75 + 0.35 * s,
        f0: 0,
        f1: 15,
        fl: Math.random() < 0.5,
        r: 0.95,
        g: 1.08,
        b: 1.14,
        a: 0.85,
        fout: 0.4
      });
    // couronne qui s'ouvre au ras de l'eau, puis ronds
    this.shock(x, y + 0.02, z, s * 2.3, 0.9, 0.7, [0.62, 0.73, 0.78]);
    if (s > 0.45) this.shock(x, y + 0.02, z, s * 1.2, 0.6, 0.8, [0.7, 0.8, 0.85]);
    this.clod(Math.round((6 + 24 * s) * this.dens()), x, z, 0.01 + 0.007 * s, 2.4 * Math.sqrt(s) + 0.8, [1.7, 1.9, 2], y);
    const m = Math.round((1 + 5 * s) * this.dens());
    for (let i = 0; i < m; i++) {
      const a = R(0, TAU),
        v = R(0.4, 1.3) * s;
      this.smoke.add({
        wait: R(0.05, 0.2),
        x,
        y: y + 0.08,
        z,
        vx: Math.cos(a) * v,
        vy: R(0.4, 1.5) * Math.sqrt(s),
        vz: Math.sin(a) * v,
        grav: 1.3,
        gy: -0.3,
        drag: 1.4,
        life: R(0.9, 1.7),
        s0: 0.16 * s,
        s1: R(0.45, 0.75) * s,
        rot: R(0, 6),
        r: 0.95,
        g: 1.04,
        b: 1.08,
        a: 0.26,
        f0: 0,
        f1: 60,
        fin: 0.15,
        fout: 0.75
      });
    }
  }
  /** étincelles sur du métal ; (dx,dy,dz) : sens de la balle, pour que la gerbe reparte vers le tireur */
  hit(x, y, z, heavy, dx, dy, dz) {
    if (this.tok < 1) return false;
    this.tok -= 1;
    const n = Math.round((heavy ? 5 : 3) * (0.5 + 0.5 * this.k));
    if (dx === undefined) this.sparks(n, x, y, z, 0, 0.5, 0, 1, 0.8, 2.6, 0.24, 0.009, heavy ? [5, 3, 1.2] : [3.6, 2, 0.8], 8, 0.03);
    else
      this.sparks(n, x, y, z, -dx * 0.7, 0.45 - dy * 0.4, -dz * 0.7, 0.75, 1.2, 4.2, 0.26, 0.01, heavy ? [5.6, 3.4, 1.4] : [4, 2.2, 0.9], 8, 0.032);
    this.glow.add({ x, y, z, s0: heavy ? 0.1 : 0.065, s1: 0.03, life: 0.05, r: 3.4, g: 2.2, b: 1.05 });
    return true;
  }
  /** traçante qui rebondit sur le blindage et part se perdre dans le ciel */
  ricochet(x, y, z, dx, dz, c = [6, 2.6, 0.8]) {
    const a = Math.atan2(dx, dz) + R(-1.1, 1.1),
      e = R(0.35, 1.1),
      L = R(1.4, 3.4);
    this.tr.put(
      x,
      y,
      z,
      x + Math.sin(a) * Math.cos(e) * L,
      y + Math.sin(e) * L,
      z + Math.cos(a) * Math.cos(e) * L,
      0.012,
      c[0],
      c[1],
      c[2],
      R(9, 16),
      0.5,
      0,
      0.9,
      0.05,
      1
    );
  }
  /**
   * Flamme de bouche. yaw : cap du tir ; o.el : site ; o.kind : 'mg' (jet long de mitrailleuse), 'gun' (canon à frein de bouche), 'star' (étoile seule) ;
   * o.a : intensité ; sans o.kind, choisi selon la taille.
   */
  muzzle(x, y, z, s, yaw, c = [4.2, 2.6, 1.1], o = {}) {
    const el = o.el || 0,
      ce = Math.cos(el),
      dx = Math.sin(yaw) * ce,
      dy = Math.sin(el),
      dz = Math.cos(yaw) * ce,
      sx = dx * CAM.rx + dy * CAM.ry + dz * CAM.rz,
      sy = dx * CAM.ux + dy * CAM.uy + dz * CAM.uz,
      q = Math.max(0.35, Math.hypot(sx, sy)), // raccourci de perspective
      rot = Math.atan2(sy, sx),
      kind = o.kind || (s > 0.28 ? 'gun' : 'mg'),
      A = o.a ?? 1,
      r = c[0] * A,
      g = c[1] * A,
      b = c[2] * A,
      rnd = (Math.random() * 4) | 0;
    if (kind !== 'star') {
      const gun = kind === 'gun',
        l = s * (gun ? 1.8 : 1.7) * R(0.82, 1.15),
        d = l * (gun ? 0.2 : 0.84);
      this.muz.add({
        x: x + dx * d,
        y: y + dy * d,
        z: z + dz * d,
        s0: l,
        s1: l * (gun ? 1.18 : 1),
        life: o.life || (gun ? 0.1 : 0.045),
        rot,
        k: -q,
        fl: false,
        f0: (gun ? 8 : 4) + rnd,
        r,
        g,
        b,
        r1: r * (gun ? 0.6 : 1), // le grand éclair blanc d'un canon vire à l'orangé en deux ou trois images
        g1: g * (gun ? 0.36 : 1),
        b1: b * (gun ? 0.2 : 1),
        ce: 2.4,
        fout: gun ? 0.75 : 0.5
      });
    }
    this.muz.add({
      x,
      y,
      z,
      s0: s * (kind === 'mg' ? 0.62 : 1.0),
      s1: s * 0.6,
      life: o.life || 0.05,
      rot: R(0, 6.28),
      f0: rnd,
      r: r * 0.8,
      g: g * 0.8,
      b: b * 0.8,
      fout: 0.6
    });
    if (s > 0.1) {
      this.glow.add({
        x: x + dx * s * 0.6,
        y: y + dy * s * 0.6,
        z: z + dz * s * 0.6,
        s0: s * 1.5,
        life: 0.05,
        r: r * 0.1,
        g: g * 0.077,
        b: b * 0.048,
        fout: 0.9
      });
      if (y - this.h(x, z) < 2.6)
        this.gglow.add({
          x: x + dx * s,
          y: this.h(x, z) + 0.05,
          z: z + dz * s,
          k: 1,
          s0: s * 3,
          life: 0.06,
          r: r * 0.09,
          g: g * 0.066,
          b: b * 0.042,
          fout: 0.9
        });
    }
  }
  /** flamme de réacteur : jet long vers (dx,dy,dz) depuis la tuyère ; à redonner à chaque image */
  plume(x, y, z, dx, dy, dz, l, r, g, b, wide = 1) {
    const sx = dx * CAM.rx + dy * CAM.ry + dz * CAM.rz,
      sy = dx * CAM.ux + dy * CAM.uy + dz * CAM.uz,
      q = Math.max(0.3, Math.hypot(sx, sy)) / wide,
      d = l * 0.84;
    this.muz.add({
      x: x + dx * d,
      y: y + dy * d,
      z: z + dz * d,
      s0: l * wide,
      one: 1,
      rot: Math.atan2(sy, sx),
      k: -q,
      f0: 4 + ((Math.random() * 4) | 0),
      r,
      g,
      b,
      a: 0.6
    });
  }
  puff(x, y, z, s, c = 0.5, a = 0.4, life = 1, vy = 0.25) {
    this.smoke.add({
      x,
      y,
      z,
      vx: R(-0.15, 0.15),
      vy,
      vz: R(-0.15, 0.15),
      drag: 0.8,
      life: life * R(0.8, 1.2),
      s0: s * 0.4,
      s1: s,
      rot: R(0, 6),
      vr: R(-0.5, 0.5),
      r: c,
      g: c * 0.97,
      b: c * 0.93,
      a,
      f0: 0,
      f1: 60,
      fin: 0.05,
      fout: 0.7
    });
  }
  /** jet de fumée ou de poussière lancé dans une direction */
  jet(n, x, y, z, dx, dy, dz, w, v0, v1, s0, s1, life, c, a = 0.5, drag = 3) {
    n = Math.round(n * this.dens());
    for (let i = 0; i < n; i++) {
      const v = R(v0, v1);
      this.smoke.add({
        x,
        y,
        z,
        vx: (dx + R(-w, w)) * v,
        vy: (dy + R(-w, w) * 0.6) * v,
        vz: (dz + R(-w, w)) * v,
        drag,
        life: life * R(0.7, 1.3),
        s0: s0 * R(0.8, 1.2),
        s1: s1 * R(0.75, 1.25),
        rot: R(0, 6),
        vr: R(-0.6, 0.6),
        r: c[0],
        g: c[1],
        b: c[2],
        a,
        f0: 2,
        f1: 60,
        fout: 0.75
      });
    }
  }
  /** point de passage au bord d'un plateau quand la ligne droite s'enfonce dans la roche, sinon null */
  crest(ax, ay, az, bx, by, bz) {
    const N = 10;
    let q = 0,
      m = by - ay;
    for (let i = 1; i < N; i++) {
      const k = i / N,
        s = (this.h(ax + (bx - ax) * k, az + (bz - az) * k) + 0.09 - ay) / k;
      if (s > m) {
        m = s;
        q = k;
      }
    }
    return q ? [ax + (bx - ax) * q, ay + m * q, az + (bz - az) * q] : null;
  }
  /** traçante qui passe par-dessus le relief : même réglages que tr.put */
  trace(ax, ay, az, bx, by, bz, w, r, g, b, speed, seg, wait = 0, pix = 1.1) {
    const m = this.crest(ax, ay, az, bx, by, bz);
    if (!m) return this.tr.put(ax, ay, az, bx, by, bz, w, r, g, b, speed, seg, wait, pix);
    this.tr.put(ax, ay, az, m[0], m[1], m[2], w, r, g, b, speed, seg, wait, pix);
    this.tr.put(m[0], m[1], m[2], bx, by, bz, w, r, g, b, speed, seg, wait + Math.hypot(m[0] - ax, m[1] - ay, m[2] - az) / speed, pix);
  }
  tracer(ax, ay, az, bx, by, bz, w = 0.02, c = [6, 3.6, 1.2], speed = 34, seg = 1.1, wait = 0) {
    this.tr.put(ax, ay, az, bx, by, bz, w, c[0], c[1], c[2], speed, seg, wait);
  }
  beam(a, b, w, c, life = 0.3, grow = 0) {
    this.lines.add({ ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], w, r: c[0], g: c[1], b: c[2], life, grow });
  }
  /** traînée de vapeur : trait blanc qui s'élargit et se dissipe */
  vapor(ax, ay, az, bx, by, bz, w, life = 0.6, a = 0.4, grow = 3, c = 0.85) {
    this.vap.add({ ax, ay, az, bx, by, bz, w, r: c, g: c, b: c, a, life, grow });
  }
  /** tir ennemi vers une tour, purement visuel : kind 'rifle' (fusil), 'mg' (mitrailleuse de bord), 'cannon' (canon de char) */
  enemyShot(x, y, z, tx, ty, tz, kind = 'rifle') {
    const yaw = Math.atan2(tx - x, tz - z),
      big = kind === 'cannon';
    this.muzzle(x, y, z, big ? 0.42 : kind === 'mg' ? 0.15 : 0.1, yaw, big ? [4.4, 2.7, 1.1] : [4, 2.2, 0.9], { kind: big ? 'gun' : 'mg' });
    this.trace(
      x,
      y,
      z,
      tx + R(-0.12, 0.12),
      ty + R(-0.08, 0.12),
      tz + R(-0.12, 0.12),
      big ? 0.03 : 0.01,
      5,
      big ? 2 : 1.5,
      0.5,
      big ? 20 : 26,
      big ? 1 : 0.7,
      0,
      big ? 1.4 : 0.9
    );
  }
  flame(x, y, z, s, vx = 0, vy = 0.5, vz = 0, life = 0.5) {
    const f = Math.random() * 40;
    this.fire.add({
      x,
      y: y + s * 0.3, // la base des flammes est en bas de l'image
      z,
      vx,
      vy,
      vz,
      drag: 1.2,
      life,
      s0: s * 0.5,
      s1: s * 1.35,
      rot: R(-0.3, 0.3),
      fl: Math.random() < 0.5,
      f0: f,
      f1: f + life * 34,
      r: 2.3,
      g: 1.32,
      b: 0.72,
      a: 0.75,
      fin: 0.06,
      fout: 0.5
    });
  }
}
