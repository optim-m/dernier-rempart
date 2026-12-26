// Fichiers binaires (modèles, éclairages, sons courts). Certains hébergements ne servent que des types courants et limitent le nombre de fichiers :
// la version livrée (tools/build.py) range donc les binaires en base64 dans des .txt, et réunit géométrie et textures d'un modèle dans un seul
// assets/models/<nom>.pak.txt. La version de travail lit les fichiers tels quels.
const TXT = true;
const MODEL = /^assets\/models\/(\w+?)(?:\.(glb)|_(col|nrm|orm)\.webp)$/;
const packs = new Map();
function bytes(s) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s).buffer;
  const b = atob(s),
    a = new Uint8Array(b.length);
  for (let i = 0; i < a.length; i++) a[i] = b.charCodeAt(i);
  return a.buffer;
}
/** refait deux fois, un peu plus tard, une lecture perdue en route : en mobilité, un fichier sur cent suffit à priver la partie d'un modèle */
export async function retry(f) {
  for (const ms of [400, 1500, 0])
    try {
      return await f();
    } catch (e) {
      if (!ms || e.final || globalThis.navigator?.onLine === false) {
        moving ||= moved()
          .catch(() => {})
          .then(() => (moving = null));
        throw e;
      }
      await new Promise(ok => setTimeout(ok, ms));
    }
}
/**
 * Page restée ouverte pendant une publication : son dossier jeu-... n'existe plus (tools/pages.py) et aucune carte ne s'ouvrirait. Si la page du site
 * en désigne un autre, on la recharge ; une fois par version, jamais en pleine partie.
 */
let moving = null;
async function moved() {
  const old = globalThis.document?.querySelector('base')?.getAttribute('href');
  if (!old || globalThis.game?.playing) return;
  const t = await (await fetch('../', { cache: 'no-store' })).text(),
    now = t.match(/<base href="([^"]+)"/)?.[1];
  if (!now || now === old || sessionStorage.getItem('jeu') === now) return;
  sessionStorage.setItem('jeu', now);
  location.reload();
}
/** contenu d'un fichier ; as : 'arrayBuffer', 'text' ou 'json' */
const get = (url, as) =>
  retry(async () => {
    const r = await fetch(url);
    if (!r.ok) throw Object.assign(new Error(url + ' : ' + r.status), { final: r.status < 500 && r.status !== 429 && r.status !== 408 });
    return r[as]();
  });
/** une pièce d'un modèle réuni, en base64. Le fichier est lu une fois pour toutes ses pièces, puis oublié */
async function piece(name, ext) {
  let p = packs.get(name);
  if (!p || p.used.has(ext)) {
    p = { used: new Set(), data: get(`assets/models/${name}.pak.txt`, 'json') };
    packs.set(name, p);
  }
  p.used.add(ext);
  const drop = () => packs.get(name) === p && packs.delete(name);
  try {
    const d = await p.data;
    if (p.used.size >= Object.keys(d).length) drop();
    if (!d[ext]) throw new Error(`${name} : ${ext} absent`);
    return d[ext];
  } catch (e) {
    drop();
    throw e;
  }
}
/** contenu d'un fichier binaire */
export async function bin(url) {
  if (!TXT || /\.mp3$/.test(url)) return get(url, 'arrayBuffer');
  const m = url.match(MODEL);
  return bytes(m ? await piece(m[1], m[2]) : await get(url + '.txt', 'text'));
}
/** adresse à donner à une image : le fichier lui-même, ou la pièce du modèle réuni */
export async function imgSrc(url) {
  const m = TXT && url.match(MODEL);
  return m ? 'data:image/webp;base64,' + (await piece(m[1], m[3])) : url;
}
