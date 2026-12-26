// Repères posés par-dessus la carte : niveau de chaque tour, double chevron doré quand l'amélioration suivante est payable. Un seul appel de dessin.
// En pleine vague, il n'en reste qu'un petit chevron : assez pour savoir quelle tour améliorer, sans couvrir la bataille.
// Ce fichier porte aussi le langage graphique partagé avec le trajet (trajet.js) et la pose des tours (guns.js) : teintes, épaisseurs comptées en
// points d'écran, liseré sombre qui garde tout lisible sur la neige, le sable et de nuit.
import * as THREE from '../../vendor/three.min.js';
import { upgradeCost } from '../data/towers.js';
import { before } from './engine.js';

/** teintes en lumière linéaire, avant l'étalonnage : vert = possible, rouge = refusé, blanc = choisi, or = à améliorer, rouge orangé = l'ennemi */
export const TEINTE = {
  vert: [0.2, 0.86, 0.34],
  rouge: [1, 0.1, 0.045],
  blanc: [0.86, 0.9, 0.84],
  or: [1, 0.56, 0.075],
  ennemi: [1, 0.082, 0.02]
};
/** ce que l'image en cours impose aux tracés : hauteur de l'écran en points, points de rendu par point d'écran, exposition à compenser */
export const mire = { uH: { value: 844 }, uD: { value: 2 }, uEx: { value: 1 } };
before.add(e => {
  mire.uH.value = e.h || 844;
  mire.uD.value = e.d || 2;
  mire.uEx.value = 1 / Math.max(0.2, e.mOut?.uniforms.ex.value || 1);
});
/** ordre de dessin : après les fumées, les poussières et les papiers (9 au plus) ; les repères des tours passent devant les barres de vie (20) */
export const ORDRE = { sol: 10, trait: 11, trajet: 12, fantome: 13, tour: 21 };

/** sommet : taille d'un point d'écran en cases au point m de la vue, et retrait vers l'œil (en cases) pour que l'herbe ne coupe pas les tracés au sol */
export const POINT = `uniform float uH;
  float point( vec4 m ) { return -2. * m.z / ( projectionMatrix[ 1 ][ 1 ] * uH ); }
  vec4 devant( vec4 m, float k ) { vec4 p = projectionMatrix * m, q = projectionMatrix * vec4( m.xyz * ( 1. - k / max( length( m.xyz ), k * 2. ) ), 1. ); p.z = q.z / q.w * p.w; return p; }`;
/** pixel : bord net ; d : distance au bord, positive à l'intérieur ; z : taille d'un point de rendu dans la même unité (sans dérivées : ni frange ni calcul de plus) */
export const NET = `float net( float d, float z ) { return clamp( .5 + d / z, 0., 1. ); }`;

/** coût de la prochaine amélioration (la moins chère des deux au dernier palier) ; Infinity : tour au plus haut */
export const suite = t =>
  t.level < 3 ? upgradeCost(t.type, t.level) : t.level === 3 ? Math.min(upgradeCost(t.type, 3, 'A'), upgradeCost(t.type, 3, 'B')) : Infinity;

const DEMI = [9.5, 13], // demi-taille du repère dessiné
  TAILLE = [0.68, 0.76], // points d'écran par unité de dessin : en pleine vague, au calme
  BORD = 0.4, // du centre de la tour au milieu du repère (cases) : à cheval sur le bord de son socle, on voit à qui il est
  NAIT = 0.3; // durée de l'apparition du chevron (s)

export class Reperes {
  constructor(scene) {
    this.max = 0;
    this.n = 0;
    this.t = 0;
    this.vif = 0; // temps d'animation restant
    this.sig = new Float64Array(0); // ce qui est affiché : numéro, niveau, payable
    this.nes = new Map(); // tour -> moment où elle est devenue payable
    this.u = { ...mire, uT: { value: 0 }, uA: { value: 0 }, uM: { value: 1 } }; // uM : 1 repère complet, 0 pleine vague
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.geo.instanceCount = 0;
    this.grandir(64);
    const m = (this.mesh = new THREE.Mesh(
      this.geo,
      new THREE.ShaderMaterial({
        uniforms: this.u,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        // sur le bord gauche du socle ; près du bord de l'écran, le repère reste entier
        vertexShader: `${POINT} attribute vec4 iP, iE; uniform float uT, uM; varying vec2 q; varying vec3 e;
          void main() {
            q = position.xy * vec2( ${DEMI[0].toFixed(1)}, ${DEMI[1].toFixed(1)} ); e = vec3( iE.xy, clamp( ( uT - iE.z ) / ${NAIT}, 0., 1. ) );
            vec4 m = viewMatrix * vec4( iP.xyz, 1. ); float px = point( m ) * mix( ${TAILLE[0]}, ${TAILLE[1]}, uM ), a = abs( projectionMatrix[ 0 ][ 0 ] / m.z );
            float x = m.x - iP.w, b = 1. / a - 9. * px;
            if ( abs( m.x ) * a < 1. ) x = max( x, -b );
            gl_Position = projectionMatrix * vec4( x + q.x * px, m.y + q.y * px, m.z, 1. );
          }`,
        fragmentShader: `uniform float uA, uEx, uD, uM; varying vec2 q; varying vec3 e; ${NET}
          // chevron effilé, pointe en haut ; s : sommet, g : liseré ; positif à l'intérieur
          float chev( float s, float g ) { float x = abs( q.x ) / 6.8, d = s - q.y; return min( min( ( d - x * 5.6 ) * .77, ( 3.2 + x * 3.7 - d ) * .88 ) + g, ( 1. - x ) * 6.8 + g ); }
          float traits( float g ) { float n = e.x, i = clamp( floor( q.x / 3.7 + n * .5 ), 0., n - 1. ), x = q.x - ( i + .5 - n * .5 ) * 3.7; return min( 1. + g - abs( x ), 2.5 + g - abs( q.y + 7.4 ) ); }
          void main() {
            float z = 1. / ( uD * mix( ${TAILLE[0]}, ${TAILLE[1]}, uM ) ), k = e.z * e.z * ( 3. - 2. * e.z ), l = ( 1. - k ) * -5., o = traits( 1.3 ), t = net( traits( 0. ), z ) * uM, a = net( o, z ) * .62 * uM, c = 0., v = 0.;
            // pleine vague : le chevron du bas rejoint celui du haut
            if ( e.y > .5 ) { float s = 12. - 5.4 * uM + l, d = max( chev( 12. + l, 0. ), chev( s, 0. ) ), f = max( chev( 12. + l, 1.4 ), chev( s, 1.4 ) ); c = net( d, z ) * k; a = max( a, net( f, z ) * .62 * k ); v = clamp( ( q.y - l ) / 12., 0., 1. ); }
            vec3 g = vec3( ${TEINTE.or} ) * mix( .82, 1.45, v ), r = mix( vec3( .012 ), vec3( ${TEINTE.blanc} ), t );
            a = max( a, max( t * .95, c ) ); if ( a < .01 ) discard;
            gl_FragColor = vec4( mix( r, g, c ) * uEx, a * uA );
          }`
      })
    ));
    m.name = 'repères des tours';
    m.frustumCulled = false;
    m.renderOrder = ORDRE.tour;
    m.visible = false;
    scene.add(m);
  }
  grandir(n) {
    // position au sol et demi-largeur de la tour ; niveau, payable, moment d'apparition
    this.max = n;
    this.P = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.E = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.geo.setAttribute('iP', this.P);
    this.geo.setAttribute('iE', this.E);
    this.geo._maxInstanceCount = undefined;
    const s = new Float64Array(n * 3);
    s.set(this.sig);
    this.sig = s;
  }
  /** visible : vue du joueur (ni caméra de combat, ni écran titre, ni partie finie) ; plein : repères complets, faux en pleine vague */
  frame(world, engine, dt, visible = true, plein = true) {
    const u = this.u,
      on = visible && !!world && !engine._free;
    this.t += Math.min(dt, 0.1);
    u.uT.value = this.t;
    u.uA.value = on ? Math.min(1, u.uA.value + dt * 6) : 0;
    this.mesh.visible = on && this.n > 0;
    if (!on) return;
    const m = u.uM.value,
      but = plein ? 1 : 0;
    if (m !== but) {
      u.uM.value = but > m ? Math.min(1, m + dt * 5) : Math.max(0, m - dt * 5);
      engine.dirty = true;
    }
    if (this.change(world)) {
      this.ecrire(world, engine.heightAt);
      this.mesh.visible = this.n > 0;
      this.vif = NAIT + 0.1;
    }
    if (this.vif > 0 || u.uA.value < 1) {
      this.vif -= dt;
      engine.dirty = true; // en pause, l'image n'est refaite que si quelque chose bouge
    }
  }
  /** une tour, un niveau ou l'état « payable » a changé */
  change(world) {
    const T = world.towers,
      S = this.sig,
      or = world.money;
    if (T.length !== this.n) return true;
    for (let i = 0, j = 0; i < T.length; i++, j += 3) {
      const t = T[i];
      if (S[j] !== t.id || S[j + 1] !== t.level || S[j + 2] !== (or >= suite(t) ? 1 : 0)) return true;
    }
    return false;
  }
  ecrire(world, h) {
    const T = world.towers,
      n = T.length;
    if (n > this.max) this.grandir(Math.max(n, this.max * 2));
    const { P, E, sig: S, nes } = this;
    for (const id of nes.keys()) if (!T.some(t => t.id === id)) nes.delete(id);
    for (let i = 0; i < n; i++) {
      const t = T[i],
        k = world.money >= suite(t) ? 1 : 0;
      if (!k) nes.delete(t.id);
      else if (!nes.has(t.id)) nes.set(t.id, this.t);
      P.setXYZW(i, t.x, (h ? h(t.x, t.z) || 0 : 0) + 0.3, t.z, BORD);
      E.setXYZW(i, t.level, k, k ? nes.get(t.id) : -9, 0);
      S[i * 3] = t.id;
      S[i * 3 + 1] = t.level;
      S[i * 3 + 2] = k;
    }
    this.n = this.geo.instanceCount = n;
    P.needsUpdate = E.needsUpdate = true;
  }
  dispose() {
    this.mesh.removeFromParent();
    this.mesh.material.dispose();
    this.geo.dispose();
  }
}
