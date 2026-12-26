// Ciel : visible seulement quand la caméra passe au ras du sol. Horizon noyé dans la brume du moment, nuages qui dérivent, halo du soleil, étoiles.
import * as THREE from '../../vendor/three.min.js';
import { noiseTexture } from './noise.js';

/** couverture nuageuse et couleur du haut du ciel selon le temps : [nuages, part de bleu, clarté] */
const CIEL = {
  jour: [0.5, 1, 1],
  foret: [0.9, 0.15, 0.95],
  neige: [1, 0.1, 0.78],
  nuit: [0.42, 0, 0.5],
  feu: [0.95, 0, 0.55],
  pluie: [1, 0.05, 0.76]
};

export class Ciel {
  constructor() {
    const c = () => new THREE.Color();
    this.u = {
      uFog: { value: c() },
      uTop: { value: c() },
      uSunC: { value: c() },
      uLit: { value: c() },
      uDark: { value: c() },
      uDir: { value: new THREE.Vector3(0, 1, 0) },
      uCov: { value: 0.5 },
      uStar: { value: 0 },
      uT: { value: 0 },
      uN: { value: null },
      uInv: { value: new THREE.Matrix4() }
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.u,
        depthWrite: false,
        toneMapped: false,
        fog: false,
        // dessiné au fond, après le décor opaque : seuls les points de ciel réellement visibles sont calculés
        vertexShader: `uniform mat4 uInv; varying vec3 vD; void main(){ gl_Position = vec4( position.xy, 1., 1. ); vec4 a = uInv * vec4( position.xy, 1., 1. ); vD = a.xyz / a.w - cameraPosition; }`,
        fragmentShader: `varying vec3 vD; uniform vec3 uFog, uTop, uSunC, uLit, uDark, uDir; uniform float uCov, uStar, uT; uniform sampler2D uN;
        void main(){
          vec3 d = normalize( vD ); float h = max( d.y, 0. ), s = max( dot( d, uDir ), 0. );
          vec3 c = mix( uFog, uTop, 1. - exp( -h * 4.2 ) );
          // la brume s'éclaire du côté du soleil
          vec2 q = d.xz / max( length( d.xz ), 1e-3 ), z = uDir.xz / max( length( uDir.xz ), 1e-3 );
          c += uSunC * ( .20 * pow( max( dot( q, z ), 0. ), 5. ) * exp( -h * 5. ) + .16 * pow( s, 9. ) );
          if ( uStar > 0. ) { vec2 g = vec2( atan( d.x, d.z ) * 46., h * 60. ), i = floor( g ); float r = fract( sin( dot( i, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
            c += uStar * step( .965, r ) * ( 1. - smoothstep( .02, .16, length( fract( g ) - .5 ) ) ) * ( r - .955 ) * 30. * smoothstep( .05, .3, h ); }
          // nappe de nuages vue par en dessous : deux échelles de bruit, bord éclairé, ventre sombre
          vec2 p = d.xz / ( h + .10 ) * .085 + vec2( uT * .0011, uT * .0005 );
          float a = texture2D( uN, p ).r * .62 + texture2D( uN, p * 2.7 + .31 ).g * .27 + texture2D( uN, p * 7.1 + .11 ).b * .11, b = texture2D( uN, p + ( uDir.xz * .018 ) ).r;
          float k = smoothstep( .80 - .52 * uCov, 1.02 - .52 * uCov, a ) * smoothstep( .015, .16, h );
          vec3 n = mix( uDark, uLit, clamp( .55 + ( a - b ) * 3.2 + .5 * pow( s, 6. ), 0., 1. ) );
          c = mix( c, mix( n, uFog, exp( -h * 7. ) ), k * .86 );
          c += uSunC * 9. * smoothstep( .99955, .99975, s ) * ( 1. - k );
          gl_FragColor = vec4( c, 1. );
        }`
      })
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 900;
    this.mesh.visible = false;
  }
  /** couleurs du moment T ; dir : direction du soleil, sun : sa couleur (intensité comprise) */
  set(T, dir, sun) {
    const u = this.u,
      [cov, blue, k] = CIEL[T.fx === 'rain' ? 'pluie' : T.env] || CIEL.jour,
      f = u.uFog.value.set(T.fog),
      l = f.r * 0.2126 + f.g * 0.7152 + f.b * 0.0722,
      n = T.night || 0;
    u.uN.value = noiseTexture();
    // haut du ciel : bleu profond par temps clair, sinon la brume assombrie ; l'heure dorée garde un peu de sa chaleur
    u.uTop.value
      .setRGB(0.1, 0.235, 0.47)
      .multiplyScalar(0.45 + l * 1.25)
      .lerp(f.clone().multiplyScalar(k), 1 - blue * 0.82);
    u.uSunC.value.copy(sun).multiplyScalar((n ? 0.02 : 0.11) / Math.max(1, T.exp));
    u.uLit.value
      .copy(sun)
      .multiplyScalar(0.2)
      .lerp(f, 0.35 + (1 - blue) * 0.35)
      .multiplyScalar(n ? 0.3 : 1.12);
    u.uDark.value.copy(f).multiplyScalar(blue ? 0.62 : 0.42);
    u.uCov.value = T.fx === 'storm' || T.fx === 'rain' ? 1 : cov;
    u.uStar.value = T.env === 'nuit' && !T.fx ? 0.8 : 0;
    u.uDir.value.copy(dir);
  }
  /** avant le rendu : le ciel ne coûte rien tant que l'horizon est hors champ ; t : horloge (s) */
  frame(cam, t) {
    cam.updateMatrixWorld();
    const M = cam.matrixWorld,
      p = Math.asin(Math.max(-1, Math.min(1, M.elements[9]))); // inclinaison du regard vers le bas
    if (!(this.mesh.visible = p < (cam.fov * Math.PI) / 360 + 0.03)) return;
    this.u.uT.value = t;
    this.u.uInv.value.multiplyMatrices(M, cam.projectionMatrixInverse);
  }
}
