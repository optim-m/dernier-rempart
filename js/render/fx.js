// Effets : particules instanciées, étincelles et traçantes calculées par la carte graphique, faisceaux, traces au sol, explosions.
import * as THREE from '../../vendor/three.min.js';
import { loadTex } from './pbr.js';

const quad = () => {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
};
const at = (g, n, k, s) => {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(k * s), s);
  a.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute(n, a);
  return a;
};
/** axes de la caméra (droite, haut) et taille d'un point d'écran à distance 1 ; tenus à jour par FX.view */
export const CAM = { rx: 1, ry: 0, rz: 0, ux: 0, uy: 0.47, uz: -0.88 };
const PX = { value: 0.0008 },
  /** lumière ambiante appliquée aux fumées et à la terre (sombre la nuit) */
  LIT = { value: new THREE.Color(1, 1, 1) },
  R = (a, b) => a + Math.random() * (b - a),
  TAU = Math.PI * 2,
  /** lot de fumées chargé au-delà de 40 % : dissipation jusqu'à 1 + 0,6 x RUSH fois plus rapide */
  RUSH = 5;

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
    this.vu = false; // déjà montrée
    this.q = Infinity; // ce qu'il lui reste à montrer (voir faint)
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
    const g = (this.g = quad());
    this.a = at(g, 'iA', max, 4);
    this.b = at(g, 'iB', max, 4);
    this.c = at(g, 'iC', max, 4);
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
          vec2 q = position.xy * ${(o.crop || 1).toFixed(2)}, uv0 = q * .5 + .5; if ( k < 0. ) q.x *= -k; float c = cos( r ), n = sin( r ); q = mat2( c, n, -n, c ) * q; vec4 mv; uv0.x = mix( uv0.x, 1. - uv0.x, fl );
          if ( k > .5 && k < 1.5 ) { mv = viewMatrix * vec4( iA.xyz + vec3( q.x, 0., q.y ) * s, 1. ); }
          else { mv = viewMatrix * vec4( iA.xyz, 1. ); mv.xy += q * s * vec2( 1., k > 1.5 ? k - 1. : 1. ); mv.xyz *= max( .3, 1. + s * ${(o.near || 0.35).toFixed(2)} / mv.z ); }
          gl_Position = projectionMatrix * mv; float f = floor( f0 ); vF = f0 - f; vec2 cell = vec2( mod( f, g.x ), floor( f / g.x ) ); vU = vec2( cell.x + uv0.x, cell.y + 1. - uv0.y ) / g;
          f = min( f + 1., g.x * g.y - 1. ); cell = vec2( mod( f, g.x ), floor( f / g.x ) ); vV = vec2( cell.x + uv0.x, cell.y + 1. - uv0.y ) / g;
          vC = vec4( iC.rgb * mix( li, vec3( 1. ), iB.w ), iC.a ); }`,
      fragmentShader: `uniform sampler2D t; uniform float add; varying vec2 vU,vV; varying vec4 vC; varying float vF; void main(){ vec4 c = texture2D( t, vU ); ${o.mix ? 'c = mix( c, texture2D( t, vV ), vF );' : ''} ${o.lum ? 'float a = c.a * vC.a; vec3 col = c.rgb * vC.rgb * a;' : o.add ? 'float a = vC.a; vec3 col = c.rgb * c.a * vC.rgb * a;' : 'float a = c.a * vC.a; vec3 col = c.rgb * vC.rgb * a;'} gl_FragColor = vec4( col, add > .5 ? 0. : a ); }`
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = o.order || 5;
  }
  /**
   * o.crop : part utile de l'image, le bord vide n'est pas dessiné ; o.near : avance vers la caméra, en tailles, sans changer l'image : évite que le sol coupe le bas des grandes particules.
   * p : {x,y,z, vx,vy,vz, life, wait, s0,s1, rot,vr, r,g,b,a, r1,g1,b1 (couleur finale), ce (vitesse du passage à cette couleur), em (0 éclairé à 1 lumineux), f0,f1 (images), fe (allure),
   *      fl (miroir), up (décalage vers le haut de l'écran, en tailles), k (0 face caméra, 1 au sol, >1 étiré, <0 étiré dans son axe), drag, grav, gy (sol), fin,fout,
   *      one (vrai : montrée une seule image, pour ce qui est redonné à chaque image), big (vrai : garde toute sa durée quand le lot est plein)}
   */
  add(o) {
    const p = new Puff(o);
    if (this.L.length < this.max) this.L.push(p);
    else this.L[faint(this.L)] = p;
    return p;
  }
  update(dt) {
    const L = this.L,
      A = this.a.array,
      B = this.b.array,
      C = this.c.array,
      mix = this.o.mix,
      full = L.length / this.max,
      // lot chargé : tout se dissipe plus vite, en fondu, au lieu d'être coupé net faute de place (les grands panaches y échappent)
      rush = this.o.rush && full > 0.4 ? dt * (1 + (full - 0.4) * RUSH) : dt;
    let n = 0;
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      if (p.one && p.vu && dt > 0) continue;
      p.t += p.t > 0 && !p.big ? rush : dt;
      if (p.t >= p.life) {
        if (p.vu) continue;
        p.t = p.life * 0.4; // plus brève que l'image (jeu accéléré, écran à 30 Hz) : montrée une fois quand même
      }
      const j = n * 4;
      L[n++] = p;
      if (p.t < 0) {
        A[j + 3] = 0;
        C[j + 3] = 0;
        continue;
      }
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
      const s = p.s0 + (p.s1 - p.s0) * (1 - (1 - f) * (1 - f)),
        up = p.up * s;
      A[j] = p.x + CAM.ux * up;
      A[j + 1] = p.y + CAM.uy * up;
      A[j + 2] = p.z + CAM.uz * up;
      A[j + 3] = s;
      B[j] = p.rot;
      const fe = p.fe ? Math.pow(f, p.fe) : f;
      B[j + 1] = (mix ? p.f0 + p.df * fe : p.f0 + Math.floor((p.df + p.fi) * fe)) + p.fl;
      B[j + 2] = p.k;
      if (p.tint) {
        const q = 1 - Math.pow(1 - f, p.ce);
        C[j] = p.r + (p.r1 - p.r) * q;
        C[j + 1] = p.g + (p.g1 - p.g) * q;
        C[j + 2] = p.b + (p.b1 - p.b) * q;
        B[j + 3] = p.em * (1 - q);
      } else {
        C[j] = p.r;
        C[j + 1] = p.g;
        C[j + 2] = p.b;
        B[j + 3] = p.em;
      }
      C[j + 3] = p.a * left * (f < p.fin ? f / p.fin : 1);
    }
    L.length = n;
    this.g.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n) {
      this.a.clearUpdateRanges();
      this.a.addUpdateRange(0, n * 4);
      this.b.clearUpdateRanges();
      this.b.addUpdateRange(0, n * 4);
      this.c.clearUpdateRanges();
      this.c.addUpdateRange(0, n * 4);
      this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true;
    }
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
    this.A = names.map(n => at(g, n, max, 4));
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
    return i * 4;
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
      for (const a of this.A) {
        // les plages s'accumulent tant qu'aucune image n'est dessinée ; three les efface après l'envoi
        if (a.updateRanges.length > 40) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, this.max * 4);
        } else a.addUpdateRange(this.lo * 4, (this.hi - this.lo + 1) * 4);
        a.needsUpdate = true;
      }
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
              ? `s *= 1. - smoothstep( .8, 1., f ); s = max( s, px * -a.z * .55 ); float r = iP.x * 37. + t * ( 6. + 9. * fract( iP.z * 13. ) ) * ( 1. - low ), c = cos( r ), n = sin( r ); a.xy += mat2( c, n, -n, c ) * ( position.xy * vec2( 1., .72 ) ) * s; a.z += s; vS = fract( iP.x * 91.7 + iP.z * 17.3 ); vC = vec4( iC.rgb * li, 1. - smoothstep( .85, 1., f ) );`
              : `s = max( s * ( 1. - f * .7 ), px * -a.z * .6 ); vec4 b = viewMatrix * vec4( p - v * iK.y, 1. ); vec2 q = a.xy - b.xy; float l = max( length( q ), 1e-4 ); q /= l; vec4 m = mix( b, a, position.x * .5 + .5 ); m.xy += vec2( -q.y, q.x ) * position.y * s + q * position.x * s; m.z += .06; a = m; float k = 1. - f; vC = vec4( iC.rgb * vec3( 1., mix( .32, 1., k * k ), mix( .08, 1., k * k * k ) ) * ( .25 + .75 * k ), 1. ); vS = 0.;`
          }
          gl_Position = projectionMatrix * a; }`,
        fragmentShader: solid
          ? `varying vec2 u; varying vec4 vC; varying float vS; void main(){ float a = atan( u.y, u.x ), r = length( u ) * ( 1.08 + .16 * sin( a * 3. + vS * 20. ) + .10 * sin( a * 5. + vS * 47. ) ); if ( r > 1. ) discard; gl_FragColor = vec4( vC.rgb * ( .62 + .5 * u.y * ( .5 + vS ) ), vC.a ); }`
          : `varying vec2 u; varying vec4 vC; void main(){ float e = max( 0., 1. - abs( u.y ) ), l = smoothstep( -1., .7, u.x ) * ( 1. - smoothstep( .8, 1., u.x ) ); float c = e * sqrt( e ), h = e * e * e * e; gl_FragColor = vec4( ( vC.rgb * c + vC.rgb * vC.rgb * h * .07 ) * l, 1. ); }`
      }),
      solid ? 4 : 7
    );
  }
  /** size : demi-largeur ; st : filé (s de trajet) ; gy : hauteur du sol */
  put(x, y, z, vx, vy, vz, life, size, r, g, b, grav = 9, drag = 0.8, st = 0.03, gy = 0, wait = 0) {
    const j = this.slot(life + wait),
      [P, V, K, C] = this.A;
    P.array[j] = x;
    P.array[j + 1] = y;
    P.array[j + 2] = z;
    P.array[j + 3] = this.t + wait;
    V.array[j] = vx;
    V.array[j + 1] = vy;
    V.array[j + 2] = vz;
    V.array[j + 3] = life;
    K.array[j] = size;
    K.array[j + 1] = st;
    K.array[j + 2] = drag;
    K.array[j + 3] = grav;
    C.array[j] = r;
    C.array[j + 1] = g;
    C.array[j + 2] = b;
    C.array[j + 3] = gy;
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
        fragmentShader: `varying vec2 u; varying vec3 vC; void main(){ float s = max( 0., u.x * .5 + .5 ), e = max( 0., 1. - abs( u.y ) ); float l = pow( s, 1.4 ) * ( 1. - smoothstep( .93, 1., s ) ); float c = e * e, h = pow( e, 5. ) * smoothstep( .15, .9, s ); gl_FragColor = vec4( ( vC * c + vec3( h ) * dot( vC, vec3( .33 ) ) * 1.6 ) * l, 1. ); }`
      }),
      7
    );
  }
  /** pix : largeur minimale en points d'écran ; drop : chute balistique ; fade : 1 = s'éteint en route */
  put(ax, ay, az, bx, by, bz, w, r, g, b, speed, seg, wait = 0, pix = 1.1, drop = 0, fade = 0) {
    const L = Math.hypot(bx - ax, by - ay, bz - az),
      j = this.slot((L + seg) / speed + wait),
      [A, B, C, D] = this.A;
    A.array[j] = ax;
    A.array[j + 1] = ay;
    A.array[j + 2] = az;
    A.array[j + 3] = w;
    B.array[j] = bx;
    B.array[j + 1] = by;
    B.array[j + 2] = bz;
    B.array[j + 3] = this.t + wait;
    C.array[j] = r;
    C.array[j + 1] = g;
    C.array[j + 2] = b;
    C.array[j + 3] = speed;
    D.array[j] = seg;
    D.array[j + 1] = pix;
    D.array[j + 2] = drop;
    D.array[j + 3] = fade;
  }
}
/** segments face caméra (lasers, rail, éclairs) ; vapor : traînées de vapeur opaques au lieu de lumière */
class Lines {
  constructor(max, vapor) {
    this.max = max;
    this.L = [];
    this.im = [];
    const g = (this.g = quad());
    this.a = at(g, 'iA', max, 4);
    this.b = at(g, 'iB', max, 4);
    this.c = at(g, 'iC', max, 4);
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
    const j = this.n++ * 4,
      A = this.a.array,
      B = this.b.array,
      C = this.c.array;
    A[j] = l.ax;
    A[j + 1] = l.ay;
    A[j + 2] = l.az;
    A[j + 3] = w;
    B[j] = l.bx;
    B[j + 1] = l.by;
    B[j + 2] = l.bz;
    C[j] = l.r;
    C[j + 1] = l.g;
    C[j + 2] = l.b;
    C[j + 3] = a;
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
    if (this.n)
      for (const a of [this.a, this.b, this.c]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, this.n * 4);
        a.needsUpdate = true;
      }
  }
}
/** traces au sol persistantes (brûlures, cratères) ; couchées sur la pente ; life : [durée pleine, durée du fondu] en secondes */
export class Decals {
  constructor(tex, max, height, lum = 0.5, life = [30, 15]) {
    this.max = max;
    this.i = 0;
    this.h = height;
    this.life = life;
    const g = (this.g = quad());
    this.a = at(g, 'iA', max, 4);
    this.b = at(g, 'iB', max, 4);
    this.c = at(g, 'iC', max, 2);
    g.instanceCount = 0;
    this.age = new Float32Array(max);
    this.al = new Float32Array(max);
    const m = new THREE.ShaderMaterial({
      uniforms: { t: { value: tex }, li: LIT },
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      vertexShader: `attribute vec4 iA,iB; attribute vec2 iC; varying vec2 u; varying float a; void main(){ float c = cos( iB.x ), s = sin( iB.x ); vec2 q = mat2( c, s, -s, c ) * position.xy * iA.w; u = ( position.xy * .5 + .5 + vec2( mod( iB.y, 2. ), floor( iB.y / 2. ) ) ) * .5; a = iB.z; gl_Position = projectionMatrix * viewMatrix * vec4( iA.x + q.x, iA.y + .025 + dot( q, iC ), iA.z + q.y, 1. ); }`,
      fragmentShader: `uniform sampler2D t; uniform vec3 li; varying vec2 u; varying float a; void main(){ vec4 c = texture2D( t, u ); gl_FragColor = vec4( c.rgb * li * ${lum.toFixed(2)}, c.a * a ); }`
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }
  dispose() {
    this.g.dispose();
    this.mesh.material.dispose();
  }
  add(x, z, s, a = 0.85) {
    const i = this.i++ % this.max,
      j = i * 4,
      q = Math.max(0.08, s * 0.6),
      sl = v => Math.max(-0.9, Math.min(0.9, v));
    this.a.array.set([x, this.h(x, z), z, s], j);
    this.b.array.set([Math.random() * 6.28, Math.floor(Math.random() * 4), a, 0], j);
    this.c.array[i * 2] = sl((this.h(x + q, z) - this.h(x - q, z)) / (2 * q));
    this.c.array[i * 2 + 1] = sl((this.h(x, z + q) - this.h(x, z - q)) / (2 * q));
    this.age[i] = 0;
    this.al[i] = a;
    this.g.instanceCount = Math.min(this.i, this.max);
    this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true;
  }
  update(dt) {
    let ch = false;
    const n = this.g.instanceCount,
      [T, F] = this.life;
    for (let i = 0; i < n; i++) {
      this.age[i] += dt;
      if (this.age[i] > T && this.al[i] > 0) {
        this.b.array[i * 4 + 2] = Math.max(0, this.al[i] * (1 - (this.age[i] - T) / F));
        ch = true;
        if (this.age[i] > T + F) this.al[i] = 0;
      }
    }
    if (ch) this.b.needsUpdate = true;
  }
}

const DUST = [0.42, 0.36, 0.28];
export class FX {
  constructor(k = 1) {
    this.k = k;
    this.group = new THREE.Group();
    this.h = () => 0;
    this.water = null; // (x, z) => vrai sur l'eau, posé par la scène
    this.fly = []; // débris qui traînent de la fumée
    this.ems = []; // sources durables : colonnes de fumée, flaques de feu
    this.load01 = 0; // encombrement (0 à 1) : ce qui est secondaire s'allège quand tout tire
    this.tok = 0; // impacts de balles encore autorisés
    this.blaze = 0; // éclairs récents (décroît en 0,2 s) : chaque nouvel éclair s'efface d'autant
    this.wx = 0.07; // vent (cases par seconde)
    this.wz = 0.03;
    this.dustC = DUST; // poussière telle qu'on la voit (assombrie la nuit), pour les lots de particules non éclairés
    this.soil = DUST; // couleur propre du sol, pour les lots éclairés par ambient()
  }
  async load() {
    const T = {};
    await Promise.all(
      ['explosion', 'blast', 'burst', 'smoke', 'fire', 'muzzle', 'glow', 'shock', 'scorch', 'crater'].map(async n => {
        T[n] = await loadTex(`assets/fx/${n}.webp`, true);
      })
    );
    this.T = T;
    const B = (n, c, r, m, o) => {
      const b = new Batch(T[n], c, r, Math.ceil(m * (o.keep ? 1 : this.k)), o);
      this.group.add(b.mesh);
      return b;
    };
    this.shockB = B('shock', 1, 1, 48, { add: 1, order: 3, keep: 1 });
    this.gglow = B('glow', 1, 1, 150, { add: 1, order: 3, keep: 1, crop: 0.9 });
    this.smoke = B('smoke', 8, 8, 1100, { order: 5, near: 0.7, mix: 1, lit: 1, rush: 1, crop: 0.93 });
    this.imp = B('burst', 8, 4, 120, { order: 5, near: 0.45, keep: 1, mix: 1, lit: 1 });
    this.fire = B('fire', 8, 8, 420, { add: 1, order: 6, near: 0.6, mix: 1 });
    this.expl = B('explosion', 8, 8, 110, { order: 6, near: 0.9, keep: 1, mix: 1 });
    this.blast = B('blast', 8, 4, 110, { order: 6, near: 0.75, keep: 1, mix: 1 });
    this.muz = B('muzzle', 4, 4, 180, { add: 1, order: 7, near: 1, keep: 1 });
    this.glow = B('glow', 1, 1, 280, { add: 1, order: 8, near: 1, keep: 1, crop: 0.9 });
    this.bat = [this.shockB, this.gglow, this.smoke, this.imp, this.fire, this.expl, this.blast, this.muz, this.glow];
    this.clods = new Motes(Math.ceil(900 * this.k), true);
    this.motes = new Motes(Math.ceil(2600 * this.k), false);
    this.tr = new Tracers(1500);
    this.vap = new Lines(120, true);
    this.lines = new Lines(420);
    this.gpu = [this.clods, this.motes, this.tr];
    for (const q of [this.clods, this.motes, this.tr, this.vap, this.lines]) this.group.add(q.mesh);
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
  /** caméra de l'image à venir : orientation des particules et largeur minimale des traits ; hpx = hauteur de l'écran en points */
  view(cam, hpx) {
    const m = cam.matrixWorld.elements;
    CAM.rx = m[0];
    CAM.ry = m[1];
    CAM.rz = m[2];
    CAM.ux = m[4];
    CAM.uy = m[5];
    CAM.uz = m[6];
    PX.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(200, hpx);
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
    if (!h) return;
    this.h = h;
    this.dec = new Decals(this.T.scorch, Math.ceil(190 * this.k), h, 0.5, [80, 25]);
    this.cra = new Decals(this.T.crater, Math.ceil(90 * this.k), h, 0.8, [95, 25]);
    this.marks.push(this.dec, this.cra);
    this.group.add(this.dec.mesh, this.cra.mesh);
  }
  /** libère la mémoire graphique (changement de qualité) */
  dispose() {
    for (const b of [...this.bat, ...this.gpu, this.vap, this.lines]) {
      b.g.dispose();
      b.mesh.material.dispose();
    }
    this.ground(null);
    for (const n in this.T) this.T[n].dispose();
  }
  clear() {
    for (const b of this.bat) {
      b.L.length = 0;
      b.update(0);
    }
    for (const r of this.gpu) r.reset();
    for (const l of [this.vap, this.lines]) {
      l.L.length = 0;
      l.update(0);
    }
    this.fly.length = this.ems.length = 0;
    this.tok = this.blaze = this.load01 = 0;
  }
  update(dt) {
    this.tok = Math.min(26 * this.k, this.tok + dt * 120 * this.k);
    this.blaze *= Math.exp(-dt * 5);
    const full = Math.max(this.smoke.L.length / this.smoke.max, this.fire.L.length / this.fire.max);
    this.load01 += (full - this.load01) * Math.min(1, dt * 3);
    if (dt > 0) {
      this.stepFly(dt);
      this.stepEms(dt);
      const wx = this.wx * dt,
        wz = this.wz * dt;
      for (const p of this.smoke.L) {
        p.x += wx;
        p.z += wz;
      }
    }
    for (const b of this.bat) b.update(dt);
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

  // ------------------------------------------------ débris fumants, colonnes, flaques de feu
  /** éclat incandescent en cloche, suivi d'une traînée de fumée noire */
  shard(x, y, z, vx, vy, vz, s, gy) {
    if (this.fly.length > 40) this.fly.shift();
    this.fly.push({ x, y, z, vx, vy, vz, s, gy, d: 0, t: 0, hot: R(0.7, 1) });
  }
  stepFly(dt) {
    const L = this.fly;
    let n = 0;
    for (let i = 0; i < L.length; i++) {
      const p = L[i];
      p.t += dt;
      p.vy -= 7.5 * dt;
      const x = p.x,
        y = p.y,
        z = p.z;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const l = Math.hypot(p.x - x, p.y - y, p.z - z),
        st = 0.085 / this.k;
      p.d += l;
      while (p.d > st) {
        p.d -= st;
        const q = l ? p.d / l : 0,
          hot = Math.max(0, p.hot - p.t * 1.6);
        this.smoke.add({
          x: p.x - (p.x - x) * q,
          y: p.y - (p.y - y) * q,
          z: p.z - (p.z - z) * q,
          vx: R(-0.06, 0.06),
          vy: R(0.02, 0.16),
          vz: R(-0.06, 0.06),
          life: R(0.55, 1.1),
          s0: p.s * 0.55,
          s1: p.s * 2.4,
          rot: R(0, 6),
          r: 0.16 + 2.8 * hot,
          g: 0.15 + 1.1 * hot,
          b: 0.14 + 0.25 * hot,
          r1: 0.13,
          g1: 0.12,
          b1: 0.115,
          em: hot > 0.05 ? 1 : 0,
          a: 0.62,
          f0: 0,
          f1: 60,
          fout: 0.75
        });
      }
      if (p.t < 0.7) this.glow.add({ x: p.x, y: p.y, z: p.z, s0: p.s * 1.05, one: 1, r: 2.2 * p.hot, g: 0.9 * p.hot, b: 0.2 * p.hot });
      if (p.y > p.gy || p.vy > 0) L[n++] = p;
      else this.dirt(p.x, p.z, 0.14, 2);
    }
    L.length = n;
  }
  /** colonne de fumée noire qui reste après une grosse explosion ; T : durée de la source */
  column(x, y, z, s, T = 2.4, c = 0.1) {
    let n = 0;
    for (const e of this.ems) if (e.k === 'col') n++;
    if (n > 9) return;
    this.ems.push({ k: 'col', x, y, z, s, t: 0, T, a: 0, c });
  }
  /** flaque de feu au sol ; se confond avec une flaque voisine déjà allumée */
  pool(x, z, r, T) {
    for (const e of this.ems)
      if (e.k === 'fire' && Math.hypot(e.x - x, e.z - z) < Math.max(0.22, e.s * 0.7)) {
        e.T = Math.max(e.T, e.t + T * 0.8);
        e.s = Math.min(0.55, Math.max(e.s, r) + 0.01);
        return e;
      }
    let n = 0;
    for (const e of this.ems) if (e.k === 'fire') n++;
    if (n > 22) return null;
    const e = { k: 'fire', x, y: this.h(x, z), z, s: r, t: 0, T, a: 0, b: 0 };
    this.ems.push(e);
    if (this.dec && Math.random() < 0.6) this.dec.add(x, z, r * 1.5, 0.75);
    return e;
  }
  stepEms(dt) {
    const L = this.ems,
      q = this.dens();
    let n = 0;
    for (let i = 0; i < L.length; i++) {
      const e = L[i];
      e.t += dt;
      const f = e.t / e.T;
      if (f >= 1) continue;
      L[n++] = e;
      const g = f < 0.15 ? 1 : 1 - (f - 0.15) / 0.85;
      if (e.k === 'col') {
        e.a += dt * 11 * q * (0.35 + 0.65 * g);
        while (e.a > 1) {
          e.a--;
          const c = e.c * R(0.8, 1.5),
            a = R(0, TAU),
            r = R(0, 0.22) * e.s;
          this.smoke.add({
            x: e.x + Math.cos(a) * r,
            y: e.y + R(0.1, 0.35) * e.s,
            z: e.z + Math.sin(a) * r,
            vx: R(-0.08, 0.08),
            vy: R(0.55, 0.95) * (0.6 + 0.4 * e.s),
            vz: R(-0.08, 0.08),
            drag: 0.35,
            life: R(1.7, 2.9),
            s0: e.s * R(0.2, 0.3),
            s1: e.s * R(0.62, 0.95),
            rot: R(0, 6),
            vr: R(-0.4, 0.4),
            r: c,
            g: c * 0.96,
            b: c * 0.92,
            a: 0.58 * (0.4 + 0.6 * g),
            f0: 2,
            f1: 60,
            fin: 0.12,
            fout: 0.65
          });
        }
      } else {
        const k = Math.min(1, g * 1.6);
        e.a += dt * (9 + 26 * e.s) * q * k;
        while (e.a > 1) {
          e.a--;
          const a = R(0, TAU),
            r = Math.sqrt(Math.random()) * e.s;
          this.flame(
            e.x + Math.cos(a) * r,
            e.y,
            e.z + Math.sin(a) * r,
            R(0.14, 0.3) * (0.55 + 0.45 * k) * (0.7 + e.s),
            0,
            R(0.15, 0.4),
            0,
            R(0.4, 0.7)
          );
        }
        e.b += dt * 7;
        if (e.b > 1) {
          e.b = 0;
          this.gglow.add({
            x: e.x,
            y: e.y + 0.05,
            z: e.z,
            k: 1,
            s0: e.s * 3.1,
            life: 0.26,
            r: 0.95 * k,
            g: 0.36 * k,
            b: 0.08 * k,
            fin: 0.35,
            fout: 0.65
          });
          if (Math.random() < 0.55 * q)
            this.puff(e.x + R(-0.5, 0.5) * e.s, e.y + 0.3, e.z + R(-0.5, 0.5) * e.s, 0.35 + e.s * 0.7, 0.07, 0.42 * k, 1.9, 0.75);
        }
      }
    }
    L.length = n;
  }

  // ------------------------------------------------ étincelles et mottes
  /** gerbe d'étincelles autour d'une direction ; w : ouverture (0 = trait, 1 = demi-sphère) */
  sparks(n, x, y, z, dx, dy, dz, w, v0, v1, life, size, c = [6, 3.2, 1.1], grav = 9, st = 0.03, gy = this.h(x, z)) {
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
        size * R(0.6, 1.2),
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
  clod(n, x, z, s, v, c = this.soil, y = this.h(x, z), wait = 0) {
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
   * Éclair de détonation : étoile blanche d'une à deux images, puis halo orangé très bref qui laisse voir la boule de feu.
   * Il grandit moins vite que la charge et s'efface quand les coups s'enchaînent : l'écran n'est jamais noyé de blanc.
   * Renvoie la force retenue (0 à 1).
   */
  blink(x, y, z, s) {
    const q = 1 / (1 + this.blaze),
      e = s < 0.8 ? s * 1.18 : 0.94 + (s - 0.8) * 0.5;
    this.blaze = Math.min(4, this.blaze + 0.15 + s * 0.75);
    this.muz.add({
      x,
      y,
      z,
      s0: e * 1.2 * (0.65 + 0.35 * q),
      s1: e,
      life: 0.04,
      f0: 12 + ((Math.random() * 4) | 0),
      rot: R(0, 6),
      r: 3.6 * q,
      g: 2.7 * q,
      b: 1.8 * q,
      fout: 0.7
    });
    this.glow.add({ x, y: y + 0.08 * s, z, s0: e * 1.9, s1: e * 1.1, life: 0.1, r: 1.3 * q, g: 0.62 * q, b: 0.22 * q, fout: 0.95 });
    return q;
  }
  /** onde de choc : anneau lumineux ; flat = au sol, sinon face caméra */
  shock(x, y, z, s, life = 0.32, a = 0.5, c = [0.6, 0.56, 0.5], flat = true) {
    a *= flat ? 0.5 : 0.38;
    this.shockB.add({
      x,
      y,
      z,
      k: flat ? 1 : 0,
      s0: s * 0.2,
      s1: s * (flat ? 0.9 : 0.72),
      life: life * 0.85,
      r: c[0],
      g: c[1],
      b: c[2],
      a,
      fout: 1,
      rot: R(0, 6)
    });
  }
  /** anneau de choc perpendiculaire à la direction d'un tir, vu en perspective */
  hoop(x, y, z, dx, dy, dz, s, life = 0.16, a = 0.5, c = [0.95, 0.88, 0.76], wait = 0) {
    const sx = dx * CAM.rx + dy * CAM.ry + dz * CAM.rz,
      sy = dx * CAM.ux + dy * CAM.uy + dz * CAM.uz,
      n = Math.max(0.2, Math.sqrt(Math.max(0, 1 - sx * sx - sy * sy)));
    this.shockB.add({ wait, x, y, z, k: -n, rot: Math.atan2(sy, sx), s0: s * 0.25, s1: s, life, r: c[0], g: c[1], b: c[2], a, fout: 1 });
  }
  /** poussière chassée au ras du sol tout autour d'un souffle */
  ring(x, z, s, n = 12, c = this.soil, a = 0.42) {
    n = Math.round(n * this.dens());
    const y = this.h(x, z) + 0.07,
      o = R(0, TAU);
    for (let i = 0; i < n; i++) {
      const q = o + ((i + R(-0.35, 0.35)) / n) * TAU,
        v = s * R(2.6, 4.2);
      this.smoke.add({
        x: x + Math.cos(q) * s * 0.18,
        y,
        z: z + Math.sin(q) * s * 0.18,
        vx: Math.cos(q) * v,
        vy: R(0.05, 0.28),
        vz: Math.sin(q) * v,
        drag: 4.2,
        life: R(0.7, 1.35),
        s0: s * 0.13,
        s1: s * R(0.34, 0.52),
        rot: R(0, 6),
        vr: R(-0.7, 0.7),
        r: c[0] * 1.15,
        g: c[1] * 1.15,
        b: c[2] * 1.15,
        a,
        f0: 4,
        f1: 60,
        fout: 0.75
      });
    }
  }
  /**
   * s : taille (1 = char). o.air : en l'air, sans trace au sol ; o.kind : 'he' (brisant, bref), 'fuel' (boule de feu grasse), sinon tiré au sort ;
   * o.col : durée de la colonne de fumée ; o.nodec : sans cratère ; o.quiet : sans terre
   */
  explosion(x, y, z, s = 1, o = {}) {
    const gy = this.h(x, z),
      q = this.dens(),
      wet = !o.air && this.water && this.water(x, z),
      kind = o.kind || (Math.random() < (s > 0.6 ? 0.5 : 0.25) ? 'fuel' : 'he'),
      fl = Math.random() < 0.5,
      z0 = s * 1.18;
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
        r: 2.6,
        g: 2.1,
        b: 1.6,
        fout: 0.7
      });
      this.gglow.add({ x, y: Math.max(gy, 0) + 0.05, z, k: 1, s0: z0 * 2.4, life: 0.25, r: 0.9, g: 0.55, b: 0.25, a: 0.9, fout: 0.95 });
      this.blast.add({ x, y, z, up: 0.42, s0: z0 * 0.7, s1: z0 * 0.9, life: 0.34, f0: 0, f1: 14, fl, r: 1.1, g: 0.8, b: 0.5, fout: 0.6 });
      this.sparks(Math.round(8 * s * q + 3), x, y + 0.1, z, 0, 0.8, 0, 0.9, 1.5, 5, 0.5, 0.012, [7, 3.4, 1.1], 7, 0.04, gy);
      return this.splash(x, z, s * 1.25);
    }
    const bk = this.blink(x, y + 0.14 * s, z, s);
    if (!o.air)
      this.gglow.add({
        x,
        y: gy + 0.05,
        z,
        k: 1,
        s0: z0 * 2.5,
        s1: z0 * 2.9,
        life: 0.45 + 0.12 * s,
        r: 1.05,
        g: 0.46,
        b: 0.13,
        a: 0.5 + 0.45 * bk,
        fout: 0.95
      });
    // boule
    const he = {
        x,
        y,
        z,
        up: 0.42,
        s0: z0 * R(1.0, 1.15),
        s1: z0 * R(1.5, 1.7),
        life: 0.8 + s * 0.36,
        f0: 5, // les premières images de la planche, presque blanches, sont laissées à l'éclair
        f1: 31,
        fe: 0.95,
        rot: R(-0.3, 0.3),
        fl,
        r: 1.15,
        g: 0.63,
        b: 0.27,
        r1: 1.12,
        g1: 1.05,
        b1: 0.98,
        a: 0.94,
        fout: 0.42
      },
      fu = {
        x,
        y: y + 0.12 * s,
        z,
        up: 0.16,
        s0: z0 * 0.85,
        s1: z0 * 1.42,
        life: 1.0 + s * 0.3,
        f0: s > 0.9 ? 13 : 10, // de même, sa boule encore lisse
        f1: 62,
        fe: 0.92,
        rot: R(-0.6, 0.6),
        fl,
        r: 0.86,
        g: 0.56,
        b: 0.28,
        r1: 1.5,
        g1: 1.38,
        b1: 1.28,
        fout: 0.15
      };
    if (kind === 'he') this.blast.add(he);
    else this.expl.add(fu);
    if (s > 0.8) {
      // grosses explosions : seconde boule décalée, jamais deux fois la même silhouette
      const a = R(0, TAU),
        d = 0.32 * s,
        b = { ...he, vu: false, fl: !fl, rot: R(-0.5, 0.5) };
      b.x += Math.cos(a) * d;
      b.z += Math.sin(a) * d;
      b.s0 *= 0.72;
      b.s1 *= 0.78;
      b.wait = R(0.04, 0.09);
      this.blast.add(b);
    }
    // éclats incandescents et braises
    this.sparks(
      Math.round((10 + s * 26) * q),
      x,
      y + 0.12,
      z,
      0,
      0.75,
      0,
      1,
      1.6 * Math.sqrt(s),
      6.2 * Math.sqrt(s),
      0.75,
      0.013 + 0.007 * s,
      [7, 3.4, 1.1],
      7,
      0.045,
      o.air ? -9 : gy
    );
    const e = Math.round(s * 14 * q);
    for (let i = 0; i < e; i++)
      this.motes.put(
        x + R(-0.3, 0.3) * s,
        y + R(0.1, 0.6) * s,
        z + R(-0.3, 0.3) * s,
        R(-0.5, 0.5),
        R(0.5, 1.5),
        R(-0.5, 0.5),
        R(0.8, 2.2),
        0.009,
        4.5,
        1.7,
        0.4,
        -0.25,
        0.9,
        0.012,
        -9,
        R(0.1, 0.4)
      );
    if (s > 0.42) {
      const n = Math.round((1.5 + s * 3.2) * q);
      for (let i = 0; i < n; i++) {
        const a = R(0, TAU),
          v = R(1.0, 3.1) * Math.sqrt(s);
        this.shard(x, y + 0.15, z, Math.cos(a) * v, R(2.4, 5) * Math.sqrt(s), Math.sin(a) * v, R(0.05, 0.085) * (0.7 + 0.3 * s), gy);
      }
    }
    // fumée qui s'attarde
    const m = Math.round((2 + s * 3.5) * q);
    for (let i = 0; i < m; i++) {
      const a = R(0, TAU),
        v = R(0.3, 1) * s,
        c = R(0.1, 0.17);
      this.smoke.add({
        wait: 0.12,
        x: x + Math.cos(a) * 0.15 * s,
        y: y + R(0.05, 0.4) * s,
        z: z + Math.sin(a) * 0.15 * s,
        vx: Math.cos(a) * v,
        vy: R(0.25, 0.8),
        vz: Math.sin(a) * v,
        drag: 1.6,
        life: R(1.5, 3),
        s0: s * R(0.28, 0.42),
        s1: s * R(0.75, 1.2),
        rot: R(0, 6),
        vr: R(-0.5, 0.5),
        r: c,
        g: c * 0.95,
        b: c * 0.9,
        a: 0.55,
        f0: 0,
        f1: 60,
        fin: 0.12,
        fout: 0.65
      });
    }
    if (o.air) return;
    this.shock(x, gy + 0.07, z, z0 * (s > 0.5 ? 2.4 : 1.8), 0.24 + 0.1 * s, s > 0.5 ? 0.6 : 0.35);
    if (!o.quiet) {
      this.dust(x, z, s, Math.round(4 * q + 1));
      if (s > 0.5) this.ring(x, z, s, 7 + s * 7);
      this.impact(x, z, s * 0.95, undefined, s > 0.75 && kind === 'he');
      this.clod(Math.round((5 + s * 16) * q), x, z, 0.022 + 0.014 * s, 3.2 * Math.sqrt(s) + 1.2);
    }
    if (!o.nodec) {
      if (this.dec) this.dec.add(x, z, s * R(0.95, 1.3), 0.88);
      if (this.cra && s > 0.38) this.cra.add(x, z, s * R(0.42, 0.6), 0.95);
    }
    if (s > 0.7 && o.col !== 0) this.column(x, gy, z, Math.min(1.5, s), o.col || 1.4 + s * 1.5);
  }
  /** très grosse charge (missile balistique, Tomahawk) : colonne de feu, champignon, double souffle au sol, grand cratère */
  mushroom(x, z, s) {
    const y = this.h(x, z),
      q = this.dens();
    this.explosion(x, y, z, s, { kind: 'fuel', col: 4.5 });
    this.blast.add({
      wait: 0.01,
      x: x + R(-0.25, 0.25),
      y,
      z: z + 0.1,
      up: 0.42,
      s0: s * 1.35,
      s1: s * 2,
      life: 1.55,
      f0: 6,
      f1: 31,
      fl: Math.random() < 0.5,
      r: 1.1,
      g: 0.63,
      b: 0.3,
      r1: 1.5,
      g1: 1.4,
      b1: 1.3,
      fout: 0.2
    });
    this.shock(x, y + 0.09, z, s * 4.6, 0.55, 0.75);
    this.ring(x, z, s * 1.7, 26, undefined, 0.5);
    this.impact(x, z, s * 1.25, undefined, true);
    this.clod(Math.round(34 * q), x, z, 0.06, 6.5);
    // la boule monte, se retourne et noircit
    for (let i = 0; i < 3; i++)
      this.expl.add({
        wait: 0.12 + i * 0.13,
        x: x + R(-0.18, 0.18) * s,
        y: y + (0.45 + i * 0.3) * s,
        z: z + R(-0.18, 0.18) * s,
        vx: 0,
        vy: 1.25 * s * (1 - i * 0.14),
        vz: 0,
        drag: 1.5,
        up: 0.1,
        s0: s * 0.6,
        s1: s * (1.05 + 0.12 * i),
        life: 1.7 + 0.25 * i,
        f0: 6,
        f1: 62,
        fe: 0.85,
        rot: R(0, 6),
        fl: i & 1,
        r: 0.86,
        g: 0.56,
        b: 0.28,
        r1: 1.5,
        g1: 1.36,
        b1: 1.25,
        fout: 0.18
      });
    // chapeau : bouffées qui s'écartent en roulant autour de l'axe
    const n = Math.round(20 * q);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + R(-0.2, 0.2),
        c = R(0.1, 0.18),
        v = R(0.35, 0.8) * s;
      this.smoke.add({
        big: 1,
        wait: R(0.35, 0.6),
        x: x + Math.cos(a) * 0.25 * s,
        y: y + R(0.85, 1.25) * s,
        z: z + Math.sin(a) * 0.25 * s,
        vx: Math.cos(a) * v,
        vy: R(0.7, 1.15) * s,
        vz: Math.sin(a) * v,
        drag: 0.95,
        life: R(3.6, 5.6),
        s0: s * R(0.3, 0.42),
        s1: s * R(0.7, 1.05),
        rot: R(0, 6),
        vr: R(-0.35, 0.35),
        r: 1.9,
        g: 0.7,
        b: 0.2,
        r1: c,
        g1: c * 0.95,
        b1: c * 0.9,
        ce: 9,
        em: 0.9,
        a: 0.62,
        f0: 0,
        f1: 60,
        fin: 0.06,
        fout: 0.55
      });
    }
    if (this.cra) this.cra.add(x, z, s * 0.85, 1);
    if (this.dec) for (let i = 0; i < 3; i++) this.dec.add(x + R(-0.7, 0.7) * s, z + R(-0.7, 0.7) * s, s * R(0.8, 1.3), 0.85);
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
  /** gerbe d'eau */
  splash(x, z, s) {
    const y = Math.max(this.h(x, z) + 0.05, -0.08),
      n = s > 0.6 ? 3 : 1;
    // colonne d'eau : une haute gerbe, deux autres décalées pour les grosses charges
    for (let i = 0; i < n; i++)
      this.imp.add({
        wait: i * 0.05,
        x: x + (i ? R(-0.25, 0.25) * s : 0),
        y,
        z: z + (i ? R(-0.1, 0.2) * s : 0),
        up: 0.72,
        s0: s * (i ? 0.7 : 1),
        s1: s * (i ? R(1.1, 1.5) : 1.9),
        life: (0.8 + 0.35 * s) * (i ? 0.8 : 1),
        f0: 0,
        f1: 15,
        fl: Math.random() < 0.5,
        r: 2,
        g: 2.3,
        b: 2.45,
        a: 0.95,
        fout: 0.35
      });
    // couronne qui s'ouvre au ras de l'eau, puis ronds et embruns
    this.shock(x, y + 0.02, z, s * 2.4, 0.9, 0.8, [0.75, 0.88, 0.95]);
    this.shock(x, y + 0.02, z, s * 1.3, 0.6, 0.9, [0.8, 0.92, 1]);
    this.clod(Math.round((8 + 26 * s) * this.dens()), x, z, 0.012 + 0.008 * s, 2.6 * Math.sqrt(s) + 0.8, [1.9, 2.1, 2.2], y);
    const m = Math.round((2 + 7 * s) * this.dens());
    for (let i = 0; i < m; i++) {
      const a = R(0, TAU),
        v = R(0.4, 1.5) * s;
      this.smoke.add({
        wait: 0.04,
        x,
        y: y + 0.08,
        z,
        vx: Math.cos(a) * v,
        vy: R(0.5, 2) * Math.sqrt(s),
        vz: Math.sin(a) * v,
        grav: 1.8,
        gy: -0.3,
        drag: 1.4,
        life: R(0.8, 1.4),
        s0: 0.16 * s,
        s1: R(0.6, 0.95) * s,
        rot: R(0, 6),
        r: 1.15,
        g: 1.3,
        b: 1.38,
        a: 0.6,
        f0: 0,
        f1: 60,
        fout: 0.75
      });
    }
  }
  /** étincelles sur du métal ; (dx,dy,dz) : sens de la balle, pour que la gerbe reparte vers le tireur */
  hit(x, y, z, heavy, dx, dy, dz) {
    if (this.tok < 1) return false;
    this.tok -= 1;
    const n = Math.round((heavy ? 5 : 3) * (0.5 + 0.5 * this.k));
    if (dx === undefined) this.sparks(n, x, y, z, 0, 0.5, 0, 1, 0.8, 2.6, 0.24, 0.009, heavy ? [7, 4.4, 1.6] : [5, 2.8, 1.1], 8, 0.03);
    else this.sparks(n, x, y, z, -dx * 0.7, 0.45 - dy * 0.4, -dz * 0.7, 0.75, 1.2, 4.2, 0.26, 0.01, heavy ? [8, 5, 1.9] : [5.5, 3.1, 1.2], 8, 0.032);
    this.glow.add({ x, y, z, s0: heavy ? 0.15 : 0.1, s1: 0.04, life: 0.06, r: 4.5, g: 2.9, b: 1.3 });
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
        s0: s * 2,
        life: 0.07,
        r: r * 0.13,
        g: g * 0.1,
        b: b * 0.06,
        fout: 0.9
      });
      if (y - this.h(x, z) < 2.6)
        this.gglow.add({
          x: x + dx * s,
          y: this.h(x, z) + 0.05,
          z: z + dz * s,
          k: 1,
          s0: s * 4,
          life: 0.09,
          r: r * 0.13,
          g: g * 0.095,
          b: b * 0.06,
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
      r: 2.4,
      g: 1.75,
      b: 1.25,
      a: 0.75,
      fin: 0.06,
      fout: 0.5
    });
  }
}
