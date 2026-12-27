// Les vivants d'abord : à tous les zooms où l'on joue, un homme est clair sur un pied sombre et se détache de la route quelle qu'elle soit ; les morts,
// eux, foncent et rejoignent le ton du sol (gore.js). De loin il est aussi un peu plus grand, et son drap uni ; en approchant, la lumière reste mais le
// drap rend sa trame, ses plis et ses couleurs. La caméra de combat ne change rien. Un seul appel de dessin (les pieds), aucun nuanceur de plus.
import * as THREE from '../../vendor/three.min.js';
import { mire, POINT, NET, TEINTE } from './reperes.js';

/**
 * Trois façons de détacher les vivants. drap : tenue au soleil (couleur mate) et part qu'elle prend ; bord : lumière qui dessine la silhouette ;
 * pied : noirceur de l'ombre de contact ; arc : trait au pied, du côté où il va (0 : aucun)
 */
export const STYLES = {
  lumiere: { drap: [0.46, 0.375, 0.225], part: 0.78, bord: [0.44, 0.36, 0.23], pied: 0.75, arc: 0 },
  repere: { drap: [0.38, 0.33, 0.23], part: 0.55, bord: [0.22, 0.2, 0.15], pied: 0.66, arc: 1 },
  lisere: { drap: [0.32, 0.28, 0.2], part: 0.3, bord: [1.5, 1.12, 0.6], pied: 0.66, arc: 0 }
};
/** style retenu */
export const STYLE = 'lumiere';
/** agrandissement des fantassins en vue d'ensemble */
export const GRAND = 0.18;
/** part de clarté ajoutée à la peinture des engins et des aéronefs en vue d'ensemble */
const CLAIR = 0.65;
/**
 * Points d'écran par case (un joueur est entre 25, vue d'ensemble, et 280, au plus près ; il joue surtout sous 90). LOIN : l'agrandissement est plein, puis
 * nul. LUMIERE : elle est pleine, puis réduite à PRES. TRAME : le drap est uni, puis laisse voir toute la tenue.
 */
const LOIN = [48, 104],
  LUMIERE = [110, 230],
  PRES = 0.5,
  TRAME = [34, 72];
/** 0 avant a, 1 après b */
const monte = (x, a, b) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/** réglage en cours, partagé par les tenues des fantassins (soldieranim.js) : couleur et part du drap, bord de lumière et trame */
export const vif = { uDrap: { value: new THREE.Vector4() }, uBord: { value: new THREE.Vector4() } };

export class Vivants {
  constructor(max) {
    this.max = max;
    this.n = 0;
    this.loin = 0; // part de l'agrandissement
    this.lum = 0; // part de la lumière
    this.trame = 0; // part de la tenue rendue au drap
    this.clair = 1;
    this.pale = 0; // sol clair (1) ou non (0)
    this.jour = this.tole = 1; // clarté du drap, et de la peinture des engins, réglées sur le sol de la carte (sol)
    this.lune = 1; // part du bord de lumière
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.A = new THREE.InstancedInterleavedBuffer(new Float32Array(max * 8), 8, 1);
    this.A.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', new THREE.InterleavedBufferAttribute(this.A, 4, 0));
    g.setAttribute('iB', new THREE.InterleavedBufferAttribute(this.A, 4, 4));
    g.instanceCount = 0;
    this.u = { ...mire, uP: { value: new THREE.Vector2() } }; // noirceur du pied, opacité de l'arc
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.u,
        transparent: true,
        depthWrite: false,
        // iA : place au sol, opacité ; iB : sens de la marche, demi-largeur et demi-longueur de ce qui pose au sol (négative : homme)
        vertexShader: `${POINT} attribute vec4 iA, iB; uniform float uD; varying vec4 v; varying vec4 e;
          void main() {
            vec2 s = abs( iB.zw ) + step( iB.w, 0. ) * vec2( .1 ) + .1, q = position.xz * s; e = vec4( s - .1, iA.w, step( iB.w, 0. ) );
            vec4 m = viewMatrix * vec4( iA.x + iB.y * q.x + iB.x * q.y, iA.y + .02, iA.z - iB.x * q.x + iB.y * q.y, 1. );
            v = vec4( q, point( m ), point( m ) / uD ); gl_Position = devant( m, .06 ); }`,
        fragmentShader: `uniform vec2 uP; uniform float uEx; varying vec4 v; varying vec4 e; ${NET}
          void main() {
            // ombre de contact : pleine sous l'homme ou la caisse, fondue autour
            float d = length( max( abs( v.xy ) - e.xy + .1, 0. ) ) / .2, a = 1. - smoothstep( 0., 1., d ); a *= a * uP.x; vec3 c = vec3( .012, .010, .008 );
            if ( uP.y > 0. && e.w > .5 ) {
              // arc ouvert vers l'arrière, effilé aux deux bouts, d'épaisseur comptée en points d'écran
              float r = length( v.xy ), t = smoothstep( -.25, .75, v.y / max( r, .01 ) ), k = net( ( .2 + .42 * t ) * v.z - abs( r - .175 ), v.w ) * smoothstep( 0., .25, t ) * uP.y;
              c = mix( c, vec3( ${TEINTE.ennemi} ) * uEx, k ); a = max( a, k ); }
            gl_FragColor = vec4( c, a * e.z ); }`
      })
    );
    this.mesh.name = 'pieds des vivants';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3; // sur le sang et les traces, sous tout le reste
    this.mesh.visible = false;
    this.style = STYLE;
  }
  /**
   * g : clarté du sol (0 à 1) ; sur le sable et la neige, où les tenues sont plus sombres, le drap s'éclaircit d'autant. nuit : les hommes y reçoivent
   * déjà une forte lumière d'appoint et un liseré de lune, un drap de plein jour les ferait blancs ; les engins, eux, se perdent sur le bitume
   */
  sol(g, nuit = 0) {
    const c = (this.pale = Math.max(0, Math.min(1, (g - 0.33) * 4)));
    this.jour = (1 + 1.7 * c) * (1 - 0.55 * nuit);
    this.tole = (1 + 1.7 * c) * (1 + 0.25 * nuit);
    this.lune = 1 - 0.6 * nuit;
  }
  /** nom d'un style de STYLES */
  set style(n) {
    this.S = STYLES[n] || STYLES[STYLE];
  }
  /** pt : points d'écran par case au milieu de la vue (0 : caméra de combat) ; dt : temps écoulé, pour passer d'une caméra à l'autre sans à-coup */
  begin(pt, dt = 1) {
    const k = Math.min(1, dt * 5);
    this.loin += ((pt > 0 ? 1 - monte(pt, ...LOIN) : 0) - this.loin) * k;
    this.trame += ((pt > 0 ? monte(pt, ...TRAME) : 1) - this.trame) * k;
    const l = (this.lum += ((pt > 0 ? 1 - (1 - PRES) * monte(pt, ...LUMIERE) : 0) - this.lum) * k);
    this.n = 0;
    this.clair = 1 + CLAIR * this.tole * l; // peinture des engins
    // sur un sol clair, un drap plus mesuré dès que la tenue se voit : trop clair, il mangerait ses plis et ses couleurs
    vif.uDrap.value.set(...this.S.drap, 0).multiplyScalar(this.jour * (1 - 0.25 * this.pale * this.trame)).w = (this.S.part + 0.13 * this.pale) * l;
    vif.uBord.value.set(...this.S.bord, 0).multiplyScalar(l * this.lune).w = this.trame;
    this.u.uP.value.set((this.S.pied + 0.15 * this.pale) * l, this.S.arc * l);
  }
  /** pose un pied : (dx, dz) sens de la marche, a opacité ; w, l : demi-largeur et demi-longueur d'un engin (sans elles, un homme) */
  add(x, y, z, dx, dz, a, w = 0.08, l = -0.08) {
    if (this.n >= this.max || this.lum * a < 0.02) return;
    const j = this.n++ * 8,
      A = this.A.array;
    A[j] = x;
    A[j + 1] = y;
    A[j + 2] = z;
    A[j + 3] = a;
    A[j + 4] = dx;
    A[j + 5] = dz;
    A[j + 6] = w;
    A[j + 7] = l;
  }
  end() {
    this.g.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    this.A.clearUpdateRanges();
    this.A.addUpdateRange(0, this.n * 8);
    this.A.needsUpdate = true;
  }
  dispose() {
    this.g.dispose();
    this.mesh.material.dispose();
  }
}
