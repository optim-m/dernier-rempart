// Sauvegarde en ligne, disponible seulement quand le jeu tourne comme page claude.ai.
// Safari peut effacer le stockage local d'une page intégrée : cette copie protège la progression.
// Ailleurs (GitHub Pages, serveur local), tout ceci reste inactif.
const wait = ms => new Promise(r => setTimeout(r, ms));

export class Cloud {
  constructor(save, onmerge) {
    this.save = save;
    this.onmerge = onmerge;
    this.doc = null; // document de la base, une fois connecté
    this.state = 'off'; // off, sync, ok, error
    this.busy = false;
    this.again = false;
    this.timer = 0;
    this.last = 0;
  }

  async start() {
    try {
      if (!window.claude?.use) return;
      const [db, user] = await Promise.all([window.claude.use('db'), window.claude.use('user')]);
      if (!db || !user) return;
      const id = await user.id();
      if (!id) return;
      this.doc = db.doc(`data/users/${id}/save`);
      this.save.onwrite = () => this.queue();
      await this.sync();
    } catch (e) {
      console.warn('sauvegarde en ligne indisponible', e);
    }
  }

  /** regroupe les écritures : au plus une toutes les 8 secondes */
  queue() {
    if (!this.doc || this.timer) return;
    this.timer = setTimeout(
      () => {
        this.timer = 0;
        this.sync();
      },
      Math.max(1500, 8000 - (Date.now() - this.last))
    );
  }

  /** envoi immédiat (mise en arrière-plan, fermeture) */
  flush() {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = 0;
    this.sync();
  }

  /** lit la copie en ligne, la réunit à la copie locale puis enregistre le résultat */
  async sync() {
    if (!this.doc) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    this.last = Date.now();
    this.state = 'sync';
    try {
      let snap = null;
      for (let i = 0; i < 5; i++) {
        snap = await this.doc.get();
        // « rien trouvé » en cache ne prouve pas que rien n'est enregistré : on relit
        if (snap.exists || !snap.metadata?.fromCache) break;
        await wait(1500 * (i + 1));
      }
      if (!snap.exists && snap.metadata?.fromCache) throw new Error('lecture en cache');
      const remote = snap.exists ? snap.data() : null;
      let blob = null;
      if (remote)
        try {
          blob = JSON.parse(remote.json);
        } catch {
          blob = null;
        }
      if (blob && this.save.merge(blob)) {
        this.save.write(true);
        this.onmerge?.();
      }
      const json = JSON.stringify(this.save.d);
      if (!remote || remote.json !== json) await this.doc.set({ json, at: Date.now() });
      this.state = 'ok';
    } catch (e) {
      console.warn('sauvegarde en ligne en échec', e);
      this.state = 'error';
    }
    this.busy = false;
    if (this.again) {
      this.again = false;
      this.queue();
    }
  }
}
