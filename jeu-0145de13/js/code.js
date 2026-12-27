// Code de sauvegarde : un état du jeu devient une suite de lettres et de chiffres, courte et vérifiable, et retour.
//
// DR2 | nombre de signes | nombre d'octets | somme de contrôle | corps
//
// Rien que des lettres et des chiffres : ni Messages, ni Notes, ni un courriel n'y touchent, et deux appuis suffisent à tout sélectionner. Le corps est
// le JSON de l'état, réduit par prédiction bit à bit (contextes mélangés, puis codage arithmétique). Tout est calculé en nombres entiers : un code écrit
// par un navigateur se relit à l'identique dans un autre.

/**
 * Sauvegarde type, apprise avant de coder comme avant de décoder : même un code court en profite. NE JAMAIS LA CHANGER, pas même d'une virgule, ni le
 * modèle plus bas : les codes déjà copiés par les joueurs deviendraient illisibles. Un nouveau modèle prend un nouveau préfixe (DR3) et garde celui-ci.
 */
const TYPE =
  '{"v":2,"t":1798300000000,"stars":{"1":{"normal":3},"2":{"normal":3,"veteran":3},"3":{"normal":3,"veteran":3,"elite":3},"4":{"normal":2},"5":{"normal":1},"10":{"normal":3,"veteran":3,"elite":3},"11":{"normal":3,"veteran":3,"elite":3},"12":{"normal":3},"13":{"normal":3}},"best":{"1":20,"2":15},"tech":{"ammo":5,"explo":5,"energy":5,"optics":5,"loader":5,"logi":5,"bounty":5,"fort":3,"recup":3,"air":3,"iem":3,"veteran":3},"run":null,"seen":{"soldat":1,"eclaireur":1,"blinde":1,"medic":1,"commando":1,"jeep":1,"truck":1,"apc":1,"tank":1,"heavy":1,"repair":1,"jammer":1,"drone":1,"uav":1,"heli":1,"boss_tank":1,"boss_heli":1,"boss_launcher":1,"boss_train":1,"boss_wing":1},"tuto":1,"cam":1,"vue":1,"from":1,"last":12,"stat":{"kills":0,"wins":1,"time":0},"set":{"quality":"auto","sound":true,"music":true,"auto":true,"shake":true,"gore":true,"slowmo":true,"vivid":false,"img":false,"all":false,"loud":false,"speed":2,"ecran":"land","eco":false,"perf":false,"vib":true}}' +
  '{"v":2,"stars":{},"best":{},"tech":{},"run":{"v":1,"level":12,"diff":"normal","endless":false,"wave":7,"money":640,"lives":20,"maxLives":20,"t":300,"kills":412,"leaks":0,"earned":2100,"spent":1900,"cd":{"strike":0,"a10":0,"emp":0,"cruise":0,"ac130":0},"seed":2061584302,"towers":[{"type":"mg","c":4,"r":6,"l":3,"b":null,"m":"first","i":320,"xp":18000,"rk":2,"k":120,"d":12000,"y":1.57},{"type":"cannon","c":7,"r":9,"l":4,"b":"A","m":"first","i":1190,"xp":0,"rk":0,"k":0,"d":0,"y":-0.52},{"type":"minigun","c":5,"r":11,"l":4,"b":"B","m":"strong","i":900},{"type":"sniper"},{"type":"flame"},{"type":"javelin"},{"type":"mortar","m":"cluster"},{"type":"missile","m":"air"},{"type":"emp","m":"last"},{"type":"gatling","m":"close"},{"type":"drone","m":"weak"},{"type":"laser"},{"type":"mlrs"},{"type":"radar"},{"type":"rail"}],' +
  '"pend":0,"en":[],"traps":[],"st":[],"gs":[],"stat":{"byType":{"soldat":200,"eclaireur":60,"jeep":12,"truck":4},"dmg":{}}},"seen":{},"diff":"veteran","diff":"elite","pend":64,"en":[{"t":"soldat","p":0,"s":8.91,"l":-0.37,"x":1.31,"z":4.92,"h":60,"m":60,"b":0,"o":-0.36,"v":0.639},{"t":"soldat","p":0,"s":8.57,"l":0.29,"x":0.66,"z":4.68,"h":60,"m":60,"b":0,"o":0.32,"v":0.639},{"t":"tank","p":1,"s":13.14,"l":0,"x":0.86,"z":6.14,"h":1980,"m":2205,"b":0,"o":0,"v":0.382,"k":0.9,"g":2,"d":1.2}],"traps":[{"type":"wire","c":5,"r":8,"ch":0,"hp":300},{"type":"mine","c":4,"r":9,"ch":3,"hp":0}],"st":[{"k":"bomb","w":"strike","t":1.2,"x":5.5,"z":8.25,"r":1.2,"d":400}],"gs":[{"x":6.5,"z":15.77,"t":13.53,"dm":7.296}]}';

const N = 9, // contextes mélangés
  B = 17, // cases par contexte, en puissance de deux
  VIF = [50412, 28494, 19859, 15241, 12365, 10403, 8978]; // vitesse d'apprentissage d'une case selon le nombre de fois où elle a servi, sur 65 536

// courbe logistique en douze bits, et son inverse : aucune fonction du navigateur, dont le dernier chiffre varie d'un moteur à l'autre
const COURBE = [
  1, 2, 3, 6, 10, 16, 27, 45, 73, 120, 194, 310, 488, 747, 1101, 1546, 2047, 2549, 2994, 3348, 3607, 3785, 3901, 3975, 4024, 4050, 4068, 4079, 4085,
  4089, 4092, 4093, 4094
];
const serre = x => {
  if (x > 2047) return 4095;
  if (x < -2047) return 1;
  const w = x & 127,
    i = (x >> 7) + 16;
  return (COURBE[i] * (128 - w) + COURBE[i + 1] * w + 64) >> 7;
};
const ETIRE = new Int16Array(4096).fill(2047);
for (let x = -2047, k = 0; x <= 2047; x++) for (const v = serre(x); k <= v; k++) ETIRE[k] = x;

/** devine chaque bit d'après les octets qui précèdent et la clé JSON en cours */
class Modele {
  constructor() {
    this.p = new Uint16Array(N << B).fill(32768); // chance d'un « 1 » dans chaque contexte
    this.n = new Uint8Array(N << B); // fois où il a servi
    this.w = new Int32Array(N * 2 * 256).fill(12000); // poids du mélange, un jeu par début d'octet
    this.x = new Int32Array(N * 2);
    this.i = new Int32Array(N);
    this.h = new Int32Array(N);
    this.o = 1; // bits déjà lus de l'octet en cours, précédés d'un 1
    this.a = this.b = 0; // huit derniers octets
    this.cle = this.avant = this.nom = this.val = this.mot = this.dans = 0;
    this.octet(0);
    for (const c of new TextEncoder().encode(TYPE))
      for (let i = 7; i >= 0; i--) {
        this.chance();
        this.voit((c >> i) & 1);
      }
  }
  /** chance que le prochain bit soit un « 1 », sur 4096 */
  chance() {
    const { p, n, w, x, i } = this,
      s = (this.s = (this.o & 255) * N * 2);
    let q = 0;
    for (let j = 0, k = 0; j < N; j++, k += 2) {
      const c = i[j],
        v = p[c] >> 4,
        vu = n[c];
      x[k] = vu ? ETIRE[v] : 0;
      x[k + 1] = vu ? (v - 2048) >> 1 : 0;
      q += x[k] * w[s + k] + x[k + 1] * w[s + k + 1];
    }
    return (this.q = serre(Math.max(-2048, Math.min(2048, Math.trunc(q / 65536)))));
  }
  /** apprend le bit réellement lu */
  voit(bit) {
    const { p, n, w, x, i, s } = this,
      e = ((bit << 12) - this.q) * 10;
    for (let k = 0; k < N * 2; k++) w[s + k] += (x[k] * e + 8192) >> 14;
    for (let j = 0; j < N; j++) {
      const c = i[j];
      p[c] += Math.trunc((((bit ? 65535 : 0) - p[c]) * VIF[n[c]]) / 65536);
      if (n[c] < 6) n[c]++;
    }
    this.o = (this.o << 1) | bit;
    if (this.o > 255) this.octet(this.o & 255);
    else this.place();
  }
  octet(c) {
    this.o = 1;
    this.b = (this.b << 8) | (this.a >>> 24);
    const a = (this.a = (this.a << 8) | c);
    if (c === 34) {
      this.dans ^= 1;
      if (this.dans) this.mot = 0;
      else this.nom = this.mot;
    } else if (this.dans) this.mot = Math.imul(this.mot + c, 0x2f0b4c47);
    if (c === 58) {
      this.avant = this.cle;
      this.cle = this.nom;
    }
    this.val = c === 58 || c === 44 || c === 123 || c === 91 ? 0 : Math.imul(this.val + c, 0x34cfa7b5) + 1; // début de la valeur
    const { b, cle, val } = this,
      L = [
        0,
        a & 255,
        a & 0xffff,
        a & 0xffffff,
        a,
        a ^ Math.imul(b & 0xffff, 0x1234567),
        cle ^ val,
        Math.imul(cle, 77) + (a & 255),
        Math.imul(cle, 3) ^ Math.imul(this.avant, 5) ^ val
      ];
    for (let j = 0; j < N; j++) this.h[j] = Math.imul(L[j] + Math.imul(j, 0x3d4d51cb), 0x2f0b4c47);
    this.place();
  }
  /** case de chaque contexte pour le bit à venir */
  place() {
    const o = Math.imul(this.o, 0x9e3779b1);
    for (let j = 0; j < N; j++) {
      const a = Math.imul(this.h[j] ^ o, 0x5bd1e995);
      this.i[j] = (j << B) + ((a ^ (a >>> 15)) & ((1 << B) - 1));
    }
  }
}
/** partage de l'intervalle [a, b] selon la chance d'un « 1 » ; tient sans arrondi dans un nombre du navigateur */
const milieu = (a, b, q) => a + Math.floor(((b - a) * q) / 4096);

function reduit(T) {
  const m = new Modele(),
    out = [];
  let a = 0,
    b = 0xffffffff;
  for (const c of T)
    for (let i = 7; i >= 0; i--) {
      const bit = (c >> i) & 1,
        k = milieu(a, b, m.chance());
      if (bit) b = k;
      else a = k + 1;
      m.voit(bit);
      while ((a ^ b) >>> 24 === 0) {
        out.push(b >>> 24);
        a = (a << 8) >>> 0;
        b = ((b << 8) | 255) >>> 0;
      }
    }
  out.push(a >>> 24); // un seul octet suffit : au-delà de la fin, le décodeur lit des 255, ce qui tombe entre a et b
  while (out[out.length - 1] === 255) out.pop();
  return out;
}
function etend(L, n) {
  const m = new Modele(),
    out = new Uint8Array(n);
  let a = 0,
    b = 0xffffffff,
    x = 0,
    j = 0;
  const lu = () => (x = ((x << 8) | (L[j++] ?? 255)) >>> 0);
  for (let i = 0; i < 4; i++) lu();
  for (let i = 0; i < n; i++) {
    for (let r = 0; r < 8; r++) {
      const k = milieu(a, b, m.chance()),
        bit = x <= k ? 1 : 0;
      if (bit) b = k;
      else a = k + 1;
      m.voit(bit);
      out[i] = (out[i] << 1) | bit;
      while ((a ^ b) >>> 24 === 0) {
        a = (a << 8) >>> 0;
        b = ((b << 8) | 255) >>> 0;
        lu();
      }
    }
  }
  return out;
}

// ------------------------------------------------ octets <-> lettres et chiffres
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
  rang = c => ABC.indexOf(c);
/** six bits par signe ; les deux derniers signes n'en portent que cinq, car il n'y a que 62 lettres et chiffres */
function signes(L) {
  let s = '',
    v = 0,
    n = 0;
  const sort = () => {
    const k = (v >> (n - 6)) & 63;
    s += ABC[k < 60 ? k : 60 + ((k >> 1) & 1)];
    n -= k < 60 ? 6 : 5;
    v &= (1 << n) - 1;
  };
  for (const c of L) {
    v = (v << 8) | c;
    n += 8;
    while (n >= 6) sort();
  }
  // les derniers bits sont complétés par des « 1 », que le décodeur ignore
  if (n) {
    v = (v << (6 - n)) | ((1 << (6 - n)) - 1);
    n = 6;
    sort();
  }
  return s;
}
function octets(s) {
  const L = [];
  let v = 0,
    n = 0;
  for (const c of s) {
    const k = rang(c),
      l = k < 60 ? 6 : 5;
    v = (v << l) | (k < 60 ? k : 30 + k - 60);
    n += l;
    if (n >= 8) {
      n -= 8;
      L.push((v >> n) & 255);
      v &= (1 << n) - 1;
    }
  }
  return L;
}
const nombre = (n, l) => {
    let s = '';
    for (; l--; n = Math.floor(n / 62)) s = ABC[n % 62] + s;
    return s;
  },
  valeur = s => [...s].reduce((n, c) => n * 62 + rang(c), 0);
/** somme de contrôle (CRC-32) */
function somme(L) {
  let c = -1;
  for (const o of L) {
    c ^= o;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

// ------------------------------------------------ écrire et lire
const MOTS = {
  absent: 'Aucun code de sauvegarde dans ce texte. Un code commence par DR2.',
  coupe: 'Ce code est incomplet : il manque la fin. Copie-le de nouveau, en entier.',
  tete: 'Ce code est incomplet : il manque le début (DR2). Copie-le de nouveau, en entier.',
  abime: 'Ce code est abîmé. Copie-le de nouveau.',
  recent: 'Ce code vient d’une version plus récente du jeu. Ferme le jeu, rouvre-le, puis recommence.'
};
/** erreur de lecture : `quoi` pour le programme, le message pour le joueur */
export const souci = quoi => Object.assign(new Error(MOTS[quoi]), { name: 'Code', quoi });
const TETE = 17, // DR2, quatre signes, quatre signes, six signes
  MAX = 4e5; // octets : vingt fois la plus grosse partie ; au-delà, le nombre lu est faux

/** code d'un état, relu aussitôt : le joueur n'emporte jamais un code que son propre téléphone ne saurait pas rouvrir */
export function ecrire(o) {
  const t = JSON.stringify(o),
    T = new TextEncoder().encode(t),
    s = signes(reduit(T)),
    code = 'DR2' + nombre(s.length, 4) + nombre(T.length, 4) + nombre(somme(T), 6) + s;
  try {
    if (JSON.stringify(lire(code)) === t) return code;
  } catch {
    /* repli ci-dessous */
  }
  return btoa(unescape(encodeURIComponent(t))); // ancien format, plus long, toujours accepté
}
/**
 * Contenu d'un code collé tel quel : espaces, retours à la ligne, guillemets, titre, signature ou texte autour sont ignorés. Renvoie l'objet d'origine,
 * exact au bit près, ou lève une erreur qui dit ce qui ne va pas ; jamais un résultat partiel.
 */
export function lire(brut) {
  const s = String(brut).replace(/[^A-Za-z0-9]/g, '');
  let e = null,
    reste = MAX; // octets à lire en tout : un texte truqué, plein de faux départs, ne fige pas l'écran
  // tous les départs possibles : le même code collé deux fois, ou un premier essai coupé suivi du bon
  for (let i = s.indexOf('DR2'); i >= 0; i = s.indexOf('DR2', i + 1)) {
    const t = s.slice(i + 3, i + TETE),
      l = valeur(t.slice(0, 4)),
      n = valeur(t.slice(4, 8)),
      corps = s.slice(i + TETE, i + TETE + l);
    if (t.length < TETE - 3 || corps.length < l) {
      e ||= souci('coupe');
      continue;
    }
    if (l && n && l < MAX && n < reste) {
      reste -= n;
      const T = etend(octets(corps), n);
      if (somme(T) === valeur(t.slice(8))) return JSON.parse(new TextDecoder().decode(T));
    }
    e ||= souci('abime');
  }
  const t = String(brut),
    o = ancien(t);
  if (o) return o;
  throw e || souci(/\bDR[3-9]\w/.test(t) ? 'recent' : /\beyJ/.test(t) ? 'abime' : /\w{30}/.test(t) ? 'tete' : 'absent');
}
/** code des versions 1 à 3.1 : JSON en base64 ; ce qui suit la dernière accolade ne compte pas */
function ancien(brut) {
  const s = brut.replace(/[^A-Za-z0-9+/]/g, ''),
    i = s.indexOf('eyJ');
  if (i < 0) return null;
  const n = s.length - i,
    b = atob(s.slice(i, n % 4 === 1 ? -1 : undefined));
  for (let k = b.lastIndexOf('}'), f = 0; k > 0 && f < 20; k = b.lastIndexOf('}', k - 1), f++)
    try {
      return JSON.parse(decodeURIComponent(escape(b.slice(0, k + 1))));
    } catch {
      /* accolade tirée du texte qui suit le code */
    }
  return null;
}
