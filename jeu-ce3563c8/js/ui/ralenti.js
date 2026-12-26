// Ralenti : le monde passe à k pendant t secondes réelles, avec une entrée brève et une sortie douce. Le son suit (audio.slow) : plus grave et plus sourd.

/** délai minimal entre deux ralentis, durée d'entrée et de sortie (s) */
const GAP = 6,
  IN = 0.1,
  OUT = 0.5;
const ease = x => x * x * (3 - 2 * x);

export class Ralenti {
  constructor(audio) {
    this.snd = k => audio && audio.slow && audio.slow(k);
    this.clear();
  }
  clear() {
    this.k = 1;
    this.t = this.dur = this.wait = 0;
    this.back = false; // le son est déjà revenu
    this.f = 1; // vitesse du moment, de k à 1
    this.snd(1);
  }
  /** met fin au ralenti en cours, sans raccourcir l'attente avant le suivant */
  stop() {
    this.dur = this.t = 0;
    this.back = false;
    this.f = 1;
    this.snd(1);
  }
  /** vrai si le ralenti part ; speed : vitesse de jeu choisie, on ne s'attarde pas à ×2 ou ×3 */
  go(k, t, speed = 1) {
    if (this.wait > 0 || !(t > 0)) return false;
    this.k = Math.max(0.25, Math.min(0.6, k));
    this.dur = Math.min(2.5, t) / Math.sqrt(speed);
    this.t = 0;
    this.wait = GAP + this.dur;
    this.snd(this.k);
    return true;
  }
  /** avance l'horloge réelle ; renvoie la vitesse du monde pour une vitesse de jeu donnée */
  step(dt, speed) {
    this.wait = Math.max(0, this.wait - dt);
    if (!this.dur) return speed;
    this.t += dt;
    const { t, dur, k } = this,
      e = t < IN ? ease(t / IN) : t < dur ? 1 : t < dur + OUT ? 1 - ease((t - dur) / OUT) : 0;
    if (t >= dur && !this.back) {
      this.back = true;
      this.snd(1);
    }
    if (t >= dur + OUT) {
      this.dur = 0;
      this.back = false;
    }
    this.f = 1 + (k - 1) * e;
    return speed + (k * Math.sqrt(speed) - speed) * e;
  }
}
