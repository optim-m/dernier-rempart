// Recherche permanente, payée en étoiles : le total coûte un peu moins que trois étoiles partout en normal (150)
export const TECH = [
  {
    id: 'ammo',
    name: 'Munitions améliorées',
    icon: 'bullet',
    max: 5,
    cost: [1, 2, 3, 4, 5],
    desc: n => `+${n * 5} % de dégâts pour les armes à balles et perforantes`,
    per: '+5 % dégâts balles et perforants'
  },
  {
    id: 'explo',
    name: 'Charges brisantes',
    icon: 'blast',
    max: 5,
    cost: [1, 2, 3, 4, 5],
    desc: n => `+${n * 5} % de dégâts explosifs, +${n * 2} % de rayon`,
    per: '+5 % dégâts explosifs, +2 % rayon'
  },
  {
    id: 'energy',
    name: 'Énergie dirigée',
    icon: 'bolt',
    max: 4,
    cost: [1, 2, 4, 5],
    desc: n => `+${n * 6} % de dégâts feu, laser et micro-ondes`,
    per: '+6 % dégâts feu et énergie'
  },
  {
    id: 'optics',
    name: 'Optiques longue portée',
    icon: 'scope',
    max: 4,
    cost: [1, 3, 4, 5],
    desc: n => `+${n * 3} % de portée pour toutes les tours`,
    per: '+3 % portée'
  },
  {
    id: 'loader',
    name: 'Chargement automatique',
    icon: 'gear',
    max: 4,
    cost: [2, 3, 4, 5],
    desc: n => `+${n * 4} % de cadence pour toutes les tours`,
    per: '+4 % cadence'
  },
  {
    id: 'logi',
    name: 'Logistique',
    icon: 'crate',
    max: 4,
    cost: [1, 2, 3, 3],
    desc: n => `+${n * 60} crédits au départ`,
    per: '+60 crédits de départ'
  },
  {
    id: 'bounty',
    name: 'Primes de guerre',
    icon: 'coin',
    max: 4,
    cost: [1, 2, 4, 5],
    desc: n => `+${n * 4} % de crédits par ennemi détruit`,
    per: '+4 % primes'
  },
  {
    id: 'fort',
    name: 'QG fortifié',
    icon: 'shield',
    max: 3,
    cost: [1, 3, 4],
    desc: n => `+${n * 3} points de structure du QG`,
    per: '+3 points de QG'
  },
  {
    id: 'recup',
    name: 'Récupération',
    icon: 'recycle',
    max: 3,
    cost: [1, 2, 3],
    desc: n => `Revente des tours à ${70 + n * 10} %`,
    per: '+10 % à la revente'
  },
  {
    id: 'air',
    name: 'Appui aérien',
    icon: 'plane',
    max: 4,
    cost: [1, 2, 3, 4],
    desc: n => `Bombes, A-10, Tomahawk et AC-130 : +${n * 15} % de dégâts, recharge -${n * 8} %`,
    per: '+15 % dégâts, -8 % recharge'
  },
  {
    id: 'iem',
    name: 'Guerre électronique',
    icon: 'wave',
    max: 3,
    cost: [1, 3, 4],
    desc: n => `IEM : +${(n * 0.7).toFixed(1).replace('.', ',')} s de paralysie, tours neutralisées ${n * 20} % moins longtemps`,
    per: '+0,7 s d’IEM, tours plus résistantes'
  },
  {
    id: 'veteran',
    name: 'Équipages vétérans',
    icon: 'star',
    max: 3,
    cost: [2, 4, 5],
    desc: n => `Les tours gagnent de l’expérience ${n * 25} % plus vite`,
    per: '+25 % d’expérience'
  }
];
export const TECH_TOTAL = TECH.reduce((s, t) => s + t.cost.reduce((a, b) => a + b, 0), 0);
export const techCost = (t, rank) => (rank < t.max ? t.cost[rank] : Infinity);

// Pouvoirs du commandant. pen : part du blindage ignorée (0,5 sans précision) ; core : facteur d'un coup direct sur un engin
export const ABILITIES = {
  strike: {
    name: 'Frappe aérienne',
    short: 'Bombes',
    icon: 'plane',
    cd: 55,
    dmg: 420,
    r: 1.05,
    frag: 1.7, // éclats, contre l'infanterie
    core: 4.9,
    len: 3.4,
    unlock: 3,
    target: true,
    desc: 'Un chasseur largue huit bombes le long de la route.'
  },
  a10: {
    name: 'Passe d’A-10',
    short: 'A-10',
    icon: 'a10',
    cd: 60,
    dmg: 135,
    dt: 'ap', // obus perforants : le tueur de chars
    r: 0.55,
    frag: 0.75,
    core: 5.6,
    len: 7,
    n: 42,
    delay: 1.5,
    dur: 1.35,
    unlock: 8,
    target: true,
    desc: 'Canon GAU-8 de 30 mm : 42 obus perforants sur sept cases de route.'
  },
  emp: {
    name: 'Impulsion IEM',
    short: 'IEM',
    icon: 'bolt',
    cd: 70,
    dur: 3.5,
    unlock: 14,
    target: false,
    desc: 'Paralyse tous les véhicules et aéronefs, ralentit l’infanterie.'
  },
  cruise: {
    name: 'Missile de croisière',
    short: 'Tomahawk',
    icon: 'missile',
    cd: 100,
    dmg: 2600,
    r: 1.5,
    frag: 2.6,
    pen: 1,
    core: 2.7,
    unlock: 21,
    target: true,
    desc: 'Un impact dévastateur sur le point choisi.'
  },
  ac130: {
    name: 'Canonnière AC-130',
    short: 'AC-130',
    icon: 'gunship',
    cd: 130,
    dur: 13,
    r: 3.2,
    // 25 mm, 40 mm, 105 mm : intervalle, temps de vol, dispersion, rayon, rayon des éclats, dégâts
    guns: [
      { k: 'gun25', gap: 0.11, tf: 0.32, spread: 0.45, r: 0.3, frag: 0.4, dmg: 26 },
      { k: 'gun40', gap: 0.42, tf: 0.42, spread: 0.35, r: 0.55, frag: 0.8, dmg: 120 },
      { k: 'gun105', gap: 2.5, tf: 0.55, spread: 0.2, r: 1.25, frag: 2.0, dmg: 900 }
    ],
    unlock: 30,
    target: true,
    desc: 'Treize secondes de 25, 40 et 105 mm sur tout ce qui bouge au sol dans le cercle.'
  }
};
export const ABILITY_ORDER = ['strike', 'a10', 'emp', 'cruise', 'ac130'];
