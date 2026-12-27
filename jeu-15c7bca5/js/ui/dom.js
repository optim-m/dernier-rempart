// Petits outils DOM, icônes vectorielles et formats français.
/** espaces insécables : ni « % » ni « : » en début de ligne */
const typo = s => s.replace(/ (?=[%:;!?»])/g, '\u00a0').replace(/« /g, '«\u00a0');
export function h(tag, at, ...kids) {
  const e = document.createElement(tag);
  if (at)
    for (const k in at) {
      const v = at[k];
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'style' && typeof v === 'object') for (const s in v) s.startsWith('--') ? e.style.setProperty(s, v[s]) : (e.style[s] = v[s]);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'html') e.innerHTML = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
  for (const c of kids.flat(3)) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(typo(String(c))));
  return e;
}
/** vagues de a à b : [« Vague » ou « Vagues », numéros] */
export const vagues = (a, b) => (a < b ? ['Vagues', `${a} ${b - a > 1 ? 'à' : 'et'} ${b}`] : ['Vague', `${b}`]);
/** icônes au trait : commandes de l'écran et de la vue ; les armes, elles, sont en silhouette pleine */
const L = d => `<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</g>`;
const P = {
  pause: '<path d="M6.8 4.5h3.5v15H6.8zM13.7 4.5h3.5v15h-3.5z"/>',
  gear: L(
    '<path d="M10.1 5.3L10.2 2.3L13.8 2.3L13.9 5.3L15.4 5.9L17.6 3.8L20.2 6.4L18.1 8.6L18.7 10.1L21.7 10.2L21.7 13.8L18.7 13.9L18.1 15.4L20.2 17.6L17.6 20.2L15.4 18.1L13.9 18.7L13.8 21.7L10.2 21.7L10.1 18.7L8.6 18.1L6.4 20.2L3.8 17.6L5.9 15.4L5.3 13.9L2.3 13.8L2.3 10.2L5.3 10.1L5.9 8.6L3.8 6.4L6.4 3.8L8.6 5.9z"/><circle cx="12" cy="12" r="3.1"/>'
  ),
  film: L('<rect x="2" y="6.2" width="13.5" height="11.6" rx="1.8"/><path d="M15.5 10.6l6-3.4v9.6l-6-3.4z"/><circle cx="8.7" cy="12" r="2.3"/>'),
  // écran debout, écran couché, et la flèche de l'un à l'autre
  turn: L(
    '<path d="M10 21H4.3A1.3 1.3 0 0 1 3 19.7V4.3A1.3 1.3 0 0 1 4.3 3h5.4A1.3 1.3 0 0 1 11 4.3V10"/><rect x="10" y="13" width="11.5" height="8" rx="1.3"/><path d="M14.5 4.2c3 .3 4.7 2 5 5M17.4 7.3l2.2 2.2 2-2.4"/>'
  ),
  pile: L('<rect x="2" y="7.5" width="17" height="9.5" rx="1.8"/><path d="M22 10.7v3.1"/><path d="M11.3 9.7l-2.6 3h3.6l-2.6 3"/>'),
  soleil: L(
    '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M5.3 18.7l1.5-1.5M17.2 6.8l1.5-1.5"/>'
  ),
  // repères de visée : ramener toute la carte à l'écran
  centre: L('<path d="M3.5 8.5v-5h5M15.5 3.5h5v5M20.5 15.5v5h-5M8.5 20.5h-5v-5"/><path d="M12 8.7v6.6M8.7 12h6.6"/>'),
  // sauvegarde : une disquette ; copier, partager, coller
  save: L(
    '<path d="M4.3 3h12.2L21 7.5v12.2a1.3 1.3 0 0 1-1.3 1.3H4.3A1.3 1.3 0 0 1 3 19.7V4.3A1.3 1.3 0 0 1 4.3 3z"/><path d="M7.5 3v5.5h8V3M7 21v-7.5h10V21"/>'
  ),
  copy: L(
    '<rect x="8.5" y="8.5" width="12.5" height="12.5" rx="1.5"/><path d="M5.5 15.5H4.4A1.4 1.4 0 0 1 3 14.1V4.4A1.4 1.4 0 0 1 4.4 3h9.7a1.4 1.4 0 0 1 1.4 1.4v1.1"/>'
  ),
  share: L('<path d="M12 14.5V2.8M7.8 6.7L12 2.5l4.2 4.2M8 10.5H5.5V21h13V10.5H16"/>'),
  paste: L(
    '<path d="M8.5 4.5H6A1.5 1.5 0 0 0 4.5 6v13.5A1.5 1.5 0 0 0 6 21h12a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 18 4.5h-2.5"/><path d="M8.5 3h7v3.5h-7zM12 10v7M8.9 14l3.1 3.1 3.1-3.1"/>'
  ),
  // crédits : une caisse de ravitaillement, lisible même à 12 points
  coin: '<path fill-rule="evenodd" d="M2.5 4.5h19v5h-19zM4 11h16v9H4zM9.5 13h5v2.6h-5z"/>',
  shield: '<path d="M12 2.2l8.2 3v6.3c0 5-3.4 8.6-8.2 10.3-4.8-1.7-8.2-5.3-8.2-10.3V5.2z"/>',
  play: '<path d="M7 4.2v15.6L19.8 12z"/>',
  fast: '<path d="M3.5 5v14l8.2-7zM12.3 5v14l8.2-7z"/>',
  star: '<path d="M12 2.3l2.950 6.2 6.8.85-5 4.7 1.3 6.750L12 17.5l-6.050 3.3 1.3-6.750-5-4.7 6.8-.85z"/>',
  lock: '<path d="M6.8 10V7.6a5.2 5.2 0 0 1 10.4 0V10H19v11H5V10zm2.3 0h5.8V7.6a2.9 2.9 0 0 0-5.8 0z"/>',
  plane:
    '<path d="M12 1.8c.9 0 1.5 1.3 1.5 3v4.3l8 5.2v2.2l-8-2.4v4.2l2.6 1.9v1.6L12 20.7l-4.1 1.1v-1.6l2.6-1.9v-4.2l-8 2.4v-2.2l8-5.2V4.8c0-1.7.6-3 1.5-3z"/>',
  a10: '<path d="M12 1.2c.8 0 1.3 1 1.3 2.4v4.6l9.5 1v2.7l-9.5.7v1.3h2.6v4.5h-2v1.7h3.6v2.1h-11v-2.1h3.6v-1.7h-2v-4.5h2.6v-1.3l-9.5-.7V9.2l9.5-1V3.6c0-1.4.5-2.4 1.3-2.4z"/>',
  gunship:
    '<path d="M12 1.5c1 0 1.6 1.1 1.6 2.6v4.1h1.8V6.6H17v1.6h2V6.8h1.6v1.6l2.2.2v2.2L13.6 12v5.4l3.6 1.6v1.9l-5.2-.8-5.2.8V19l3.6-1.6V12l-9.2-1.2V8.6l2.2-.2V6.8H5v1.4h2V6.6h1.6v1.6h1.8V4.1c0-1.5.6-2.6 1.6-2.6z"/>',
  bolt: '<path d="M13.5 1.8L4.6 13.6h5.6L9 22.2l9.4-12.6h-5.8z"/>',
  missile:
    '<path d="M20.8 3.2c-4.3.1-7.7 1.5-10.3 4.1l-4.8.9-2.6 2.8 3.7.8-1 2.3 3.2 3.2 2.3-1 .8 3.7 2.8-2.6.9-4.8c2.6-2.6 4-6 4.1-10.3zM5.7 17l-2.9 4.2L7 18.3z"/>',
  scope:
    '<path fill-rule="evenodd" d="M11 1.5h2v2.6a8 8 0 0 1 6.9 6.9h2.6v2h-2.6a8 8 0 0 1-6.9 6.9v2.6h-2v-2.6A8 8 0 0 1 4.1 13H1.5v-2h2.6A8 8 0 0 1 11 4.1zM12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm0 4.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z"/>',
  up: '<path d="M12 3.5l8.5 8.7-2.3 2.3L12 8.2l-6.2 6.3-2.3-2.3zM12 11l5.6 5.7-2 2.1-3.6-3.7-3.6 3.7-2-2.1z"/>',
  sell: '<path d="M12 21L3.5 11.6h5V3h7v8.6h5z"/>',
  check: '<path d="M9.5 19.3L2.8 12.6l2.3-2.3 4.4 4.4 9.4-9.4 2.3 2.3z"/>',
  close: '<path d="M5.3 3.1L12 9.8l6.7-6.7 2.2 2.2L14.2 12l6.7 6.7-2.2 2.2L12 14.2l-6.7 6.7-2.2-2.2L9.8 12 3.1 5.3z"/>',
  back: '<path d="M15.5 3.5l2.3 2.3L11.6 12l6.2 6.2-2.3 2.3L7 12z"/>',
  next: '<path d="M8.5 3.5L6.2 5.8l6.2 6.2-6.2 6.2 2.3 2.3L17 12z"/>',
  book: '<path d="M3 4.5c3.2-1 6.2-.8 9 .9 2.8-1.7 5.8-1.9 9-.9v14.3c-3.2-1-6.2-.8-9 .9-2.8-1.7-5.8-1.9-9-.9zm8 2.4c-1.9-1-3.9-1.2-6-.8v10.5c2.1-.3 4.1 0 6 .8z" fill-rule="evenodd"/>',
  flask:
    '<path d="M8.5 2h7v2.2h-1.2v4.9l5.4 9.3c.9 1.6-.1 3.6-2 3.6H6.3c-1.9 0-2.9-2-2-3.6l5.4-9.3V4.2H8.5zm1.2 11.5h4.6l-1.9-3.3V4.2h-.8v6z" fill-rule="evenodd"/>',
  skull:
    '<path fill-rule="evenodd" d="M12 2c5 0 8.7 3.5 8.7 8.2 0 3-1.3 5.1-3.5 6.5V20c0 1-.8 1.8-1.8 1.8H8.6c-1 0-1.8-.8-1.8-1.8v-3.3c-2.2-1.4-3.5-3.5-3.5-6.5C3.3 5.5 7 2 12 2zM8.4 9.3a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2zm7.2 0a2.1 2.1 0 1 0 0 4.2 2.1 2.1 0 0 0 0-4.2zM12 13.7l-1.3 2.6h2.6z"/>',
  sound:
    '<path d="M3 9h4l5.5-4.8v15.6L7 15H3zM15 8.2a5 5 0 0 1 0 7.6l-1-1.3a3.3 3.3 0 0 0 0-5zm2.6-3.1a9 9 0 0 1 0 13.8l-1.1-1.4a7.2 7.2 0 0 0 0-11z"/>',
  music: '<path d="M8.5 4.5L20 2v14.3a3.3 3.3 0 1 1-2.2-3.1V7l-7.1 1.5v9.8a3.3 3.3 0 1 1-2.2-3.1z"/>',
  blast: '<path d="M12 1.5l2 5.6 5.4-2.6-2.6 5.4 5.7 2.1-5.7 2.1 2.6 5.4-5.4-2.6-2 5.6-2-5.6-5.4 2.6 2.6-5.4L1.5 12l5.7-2.1-2.6-5.4L10 7.1z"/>',
  bullet: '<path d="M7 9.5C7 6 9 3.2 12 1.5c3 1.7 5 4.5 5 8V17H7zM7 18.5h10v3.7H7z"/>',
  crate:
    '<path fill-rule="evenodd" d="M2.5 6.5L12 2l9.5 4.5v11L12 22l-9.5-4.5zm3 2.3v7.1l5.2 2.5v-7.1zm13 0l-5.2 2.5v7.1l5.2-2.5zM12 4.8L7.4 7 12 9.1 16.6 7z"/>',
  recycle:
    '<path d="M12 3a9 9 0 0 1 8.6 6.4h-2.9A6.3 6.3 0 0 0 7 8.1l2.7 2.7H2.8V3.9L5.1 6.2A9 9 0 0 1 12 3zm9.2 10.2v6.9l-2.3-2.3A9 9 0 0 1 3.4 14.6h2.9A6.3 6.3 0 0 0 17 15.9l-2.7-2.7z"/>',
  wave: '<path d="M10.6 13.3h2.8L15.5 22H8.5zM12 7.6a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2zM7.3 5.5l1.4 1.4a4.7 4.7 0 0 0 0 6.6l-1.4 1.4a6.7 6.7 0 0 1 0-9.4zm9.4 0a6.7 6.7 0 0 1 0 9.4l-1.4-1.4a4.7 4.7 0 0 0 0-6.6zM4.5 2.7l1.4 1.4a8.7 8.7 0 0 0 0 12.2l-1.4 1.4a10.6 10.6 0 0 1 0-15zm15 0a10.6 10.6 0 0 1 0 15l-1.4-1.4a8.7 8.7 0 0 0 0-12.2z"/>',
  infinite:
    '<path d="M7 7c2.2 0 3.7 1.6 5 3.3C13.3 8.6 14.8 7 17 7a5 5 0 0 1 0 10c-2.2 0-3.7-1.6-5-3.3C10.7 15.4 9.2 17 7 17A5 5 0 0 1 7 7zm0 2.6a2.4 2.4 0 0 0 0 4.8c1.2 0 2.2-1.1 3.3-2.4C9.2 10.7 8.2 9.6 7 9.6zm10 0c-1.2 0-2.2 1.1-3.3 2.4 1.1 1.3 2.1 2.4 3.3 2.4a2.4 2.4 0 0 0 0-4.8z"/>',
  retry: '<path d="M12 3a9 9 0 1 1-8.7 11.2h3A6.2 6.2 0 1 0 7.6 7.6L10.5 10.5H2.8V2.8l2.7 2.7A9 9 0 0 1 12 3z"/>',
  home: '<path d="M12 2.5L22 11h-3v10h-5.5v-6h-3v6H5V11H2z"/>',
  flag: '<path d="M5 2h2.2v1.2c4-1.5 6.6 2 11.8.3v10c-5.2 1.7-7.8-1.8-11.8-.3V22H5z"/>',
  hand: '<path d="M9.5 2.5a1.7 1.7 0 0 1 1.7 1.7v5.3l6.4 1.3c1.3.3 2.2 1.4 2 2.8l-.7 5.2a3.6 3.6 0 0 1-3.6 3.2h-4.2c-1.1 0-2.1-.5-2.8-1.4L3.7 15.2c-.8-1.1.6-2.5 1.7-1.8l2.4 1.5V4.2a1.7 1.7 0 0 1 1.7-1.7z"/>',
  map: '<path d="M3 3h7v2.5H7.2l3.6 3.6-1.7 1.7-3.6-3.6V10H3zM21 3v7h-2.5V7.2l-3.6 3.6-1.7-1.7 3.6-3.6H14V3zM3 21v-7h2.5v2.8l3.6-3.6 1.7 1.7-3.6 3.6H10V21zM21 21h-7v-2.5h2.8l-3.6-3.6 1.7-1.7 3.6 3.6V14H21z"/>',
  help: '<path fill-rule="evenodd" d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm-1.3 13.8v2.6h2.6v-2.6zM12 5.7c-2.3 0-3.9 1.4-4 3.7h2.4c0-1 .6-1.6 1.6-1.6.9 0 1.5.5 1.5 1.3 0 .7-.3 1.1-1.3 1.7-1.1.7-1.5 1.3-1.5 2.6v.7H13v-.5c0-.7.3-1 1.2-1.6 1.2-.8 1.8-1.6 1.8-2.9 0-2-1.6-3.4-4-3.4z"/>'
};
export const icon = (n, c = '') => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'i ' + c);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('fill', 'currentColor');
  s.innerHTML = P[n] || '';
  return s;
};
const NF = new Intl.NumberFormat('fr-FR');
export const num = n => NF.format(Math.round(n));
export const dec = (n, d = 1) => n.toLocaleString('fr-FR', { maximumFractionDigits: d });
export const short = n => (n >= 1e6 ? dec(n / 1e6) + ' M' : n >= 1e4 ? dec(n / 1e3, 0) + ' k' : num(n));
/** nombre et mot accordé : « 1 homme », « 12 hommes » */
export const plu = (n, mot) => `${num(n)} ${mot}${n > 1 ? 's' : ''}`;
export const stars = (n, c = '') =>
  h(
    'span',
    { class: 'stars ' + c, 'aria-label': `${n} étoiles sur 3` },
    [0, 1, 2].map(i => icon('star', i < n ? 'on' : 'off'))
  );
export const pic = (kind, n, alt = '') => h('img', { class: 'pic', src: `assets/ui/${kind}_${n}.webp`, alt, draggable: 'false', decoding: 'async' });
/** vignette d'une tour à un palier : 1, 2, 3, 'A' ou 'B' (tools/icons.mjs) ; la barre montre le niveau 1, celui que l'on achète */
export const vignette = (type, palier) => (palier === 1 ? type : `${type}_${palier}`);
