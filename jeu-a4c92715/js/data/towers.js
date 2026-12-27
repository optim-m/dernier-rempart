// Tourelles : statistiques pures, sans rendu. Portées et rayons en cases (1 case = 4 m), dégâts par coup.
// kind : bullet (tir instantané) | shell (obus tendu) | arty (tir courbe) | missile (guidé) | rocket (salve courbe)
//        missile + top : attaque par le haut ; missile + drone : munition rôdeuse
//        flame (cône) | beam (laser) | aura (ralentissement) | support (radar) | rail (perforant en ligne)
// splash : rayon de l'explosion ; frag : rayon des éclats, mortels pour l'infanterie seulement ; pierce : hommes traversés derrière la cible
// dt (type de dégâts) : bullet, ap, he, fire, energy. Voir MULT dans enemies.js.
export const TOWERS = {
  mg: {
    name: 'Browning M2',
    short: 'M2 .50',
    fem: true,
    cost: 100,
    kind: 'bullet',
    dt: 'bullet',
    air: true,
    ground: true,
    turn: 9,
    desc: 'Mitrailleuse lourde de 12,7 mm, jumelée au niveau 3. Polyvalente et bon marché, redoutable contre l’infanterie.',
    lv: [
      { dmg: 7, rate: 6, range: 2.7, pierce: 1 },
      { cost: 80, dmg: 10, rate: 7, range: 2.8, pierce: 1 },
      { cost: 150, dmg: 14, rate: 8.5, range: 3.0, pierce: 1 }
    ],
    A: { name: 'Quad .50', cost: 380, dmg: 16, rate: 19, range: 3.2, desc: 'Quatre canons : cadence écrasante.' },
    B: {
      name: 'CROWS perforant',
      cost: 400,
      dmg: 42,
      rate: 7,
      range: 3.5,
      pierce: 2,
      dt: 'ap',
      desc: 'Munitions perforantes : efficace contre les blindés, traverse trois hommes.'
    }
  },
  minigun: {
    name: 'Minigun M134',
    short: 'Minigun',
    cost: 240,
    kind: 'bullet',
    dt: 'bullet',
    air: true,
    ground: true,
    turn: 8,
    spinup: 0.55,
    desc: 'Six tubes rotatifs de 7,62 mm, 30 balles par seconde. Fauche l’infanterie, ricoche sur les blindés.',
    lv: [
      { dmg: 5.2, rate: 28, range: 2.6, pierce: 1 },
      { cost: 180, dmg: 7.5, rate: 30, range: 2.75, pierce: 1 },
      { cost: 320, dmg: 11, rate: 32, range: 2.9, pierce: 1 }
    ],
    A: { name: 'Double M134', cost: 760, dmg: 11.5, rate: 60, range: 3.1, desc: 'Deux miniguns jumelés : un mur de balles.' },
    B: {
      name: 'M134 incendiaire',
      cost: 780,
      dmg: 14.5,
      rate: 32,
      range: 3.2,
      burn: 70,
      burnT: 2.5,
      desc: 'Balles incendiaires : tout ce qui est touché prend feu.'
    }
  },
  cannon: {
    name: 'Canon de 105 mm',
    short: 'Canon',
    cost: 200,
    kind: 'shell',
    dt: 'ap',
    air: false,
    ground: true,
    turn: 3.5,
    speed: 16,
    soft: 0.6,
    desc: 'Tourelle blindée, canon de 105 mm. Gros dégâts sur les blindés, éclats contre l’infanterie. Au sol uniquement.',
    lv: [
      { dmg: 90, rate: 0.8, range: 3.1, splash: 0.35, frag: 0.72 },
      { cost: 150, dmg: 140, rate: 0.85, range: 3.2, splash: 0.4, frag: 0.8 },
      { cost: 260, dmg: 215, rate: 0.95, range: 3.4, splash: 0.45, frag: 0.88 }
    ],
    A: {
      name: 'Rheinmetall 120 mm',
      cost: 620,
      dmg: 640,
      rate: 0.8,
      range: 4.0,
      splash: 0.5,
      frag: 1.05,
      armorPen: 0.5,
      desc: 'Obus-flèche : ignore la moitié du blindage.'
    },
    B: {
      name: 'Bitube automatique',
      cost: 580,
      dmg: 170,
      rate: 2.9,
      range: 3.5,
      splash: 0.7,
      frag: 0.95,
      dt: 'he',
      desc: 'Obus explosifs en cadence rapide.'
    }
  },
  sniper: {
    name: 'Sniper Barrett .50',
    short: 'Barrett',
    cost: 220,
    kind: 'bullet',
    dt: 'ap',
    air: true,
    ground: true,
    turn: 6,
    mode: 'strong',
    desc: 'Très longue portée, coups critiques. Vise l’ennemi le plus solide ; la balle traverse jusqu’à trois hommes alignés.',
    lv: [
      { dmg: 115, rate: 0.5, range: 5.0, crit: 0.15, pierce: 2 },
      { cost: 170, dmg: 175, rate: 0.55, range: 5.4, crit: 0.2, pierce: 2 },
      { cost: 300, dmg: 265, rate: 0.6, range: 5.8, crit: 0.25, pierce: 2 }
    ],
    A: {
      name: 'Antimatériel thermique',
      cost: 700,
      dmg: 780,
      rate: 0.46,
      range: 6.8,
      crit: 0.3,
      reveal: true,
      desc: 'Un coup, un blindé. Optique thermique : révèle les furtifs.'
    },
    B: {
      name: 'Double Barrett',
      cost: 640,
      dmg: 225,
      rate: 1.4,
      range: 5.9,
      crit: 0.25,
      desc: 'Deux fusils superposés tirent à tour de rôle : cadence plus que doublée.'
    }
  },
  flame: {
    name: 'Lance-flammes',
    short: 'Flammes',
    cost: 170,
    kind: 'flame',
    dt: 'fire',
    air: false,
    ground: true,
    turn: 6,
    soft: 0.6,
    desc: 'Cône de feu à courte portée. Brûle tout un peloton et laisse les cibles en flammes.',
    lv: [
      { dps: 50, range: 1.75, arc: 0.45, burn: 14, burnT: 2.5 },
      { cost: 130, dps: 80, range: 1.85, arc: 0.5, burn: 22, burnT: 2.8 },
      { cost: 230, dps: 128, range: 2.0, arc: 0.55, burn: 34, burnT: 3 }
    ],
    A: { name: 'Napalm', cost: 520, dps: 195, range: 2.3, arc: 0.7, burn: 80, burnT: 4.5, desc: 'Le feu colle : brûlure longue et violente.' },
    B: {
      name: 'Thermobarique',
      cost: 560,
      dps: 310,
      range: 2.5,
      arc: 0.42,
      burn: 45,
      burnT: 3,
      armorPen: 0.6,
      desc: 'Chaleur extrême qui traverse le blindage.'
    }
  },
  javelin: {
    name: 'Missile Javelin',
    short: 'Javelin',
    cost: 260,
    kind: 'missile',
    dt: 'ap',
    air: false,
    ground: true,
    top: true,
    turn: 4,
    speed: 6.5,
    armorPen: 0.4,
    mode: 'strong',
    soft: 0.7,
    desc: 'Missile antichar guidé : monte, puis plonge sur le toit du blindé.',
    lv: [
      { dmg: 330, rate: 0.3, range: 4.8, splash: 0.4, frag: 0.6 },
      { cost: 210, dmg: 510, rate: 0.33, range: 5.2, splash: 0.42, frag: 0.65 },
      { cost: 360, dmg: 780, rate: 0.36, range: 5.6, splash: 0.45, frag: 0.7 }
    ],
    A: { name: 'Spike NLOS', cost: 880, dmg: 2000, rate: 0.32, range: 8.5, splash: 0.7, frag: 1.1, desc: 'Missile lourd qui frappe hors de vue.' },
    B: { name: 'TOW quadruple', cost: 820, dmg: 720, rate: 1.05, range: 5.8, splash: 0.5, frag: 0.75, desc: 'Quatre tubes : tir presque continu.' }
  },
  mortar: {
    name: 'Obusier de 155 mm',
    short: 'Obusier',
    cost: 300,
    kind: 'arty',
    dt: 'he',
    air: false,
    ground: true,
    turn: 1.8,
    minRange: 1.6,
    speed: 5.5,
    mode: 'cluster',
    soft: 0.39,
    desc: 'Pièce de 155 mm. Tir courbe à très longue portée, éclats qui fauchent un groupe entier, aveugle de près.',
    lv: [
      { dmg: 245, rate: 0.26, range: 6.2, splash: 1.0, frag: 1.45 },
      { cost: 220, dmg: 385, rate: 0.29, range: 6.6, splash: 1.1, frag: 1.6 },
      { cost: 380, dmg: 590, rate: 0.32, range: 7.0, splash: 1.2, frag: 1.75 }
    ],
    A: {
      name: 'Obusier lourd 155/52',
      cost: 850,
      dmg: 1400,
      rate: 0.36,
      range: 8.5,
      splash: 1.45,
      frag: 2.2,
      desc: 'Tube long, obus lourds : portée sur presque toute la carte.'
    },
    B: {
      name: 'Mortiers jumelés 120',
      cost: 760,
      dmg: 450,
      rate: 1.25,
      range: 6.5,
      splash: 1.05,
      frag: 1.5,
      stun: 0.35,
      desc: 'Pluie d’obus qui sonne les cibles.'
    }
  },
  missile: {
    name: 'Batterie SAM',
    short: 'SAM',
    fem: true,
    cost: 320,
    kind: 'missile',
    dt: 'he',
    air: true,
    ground: true,
    turn: 4,
    speed: 7,
    airMult: 1.6,
    mode: 'air',
    soft: 0.75,
    desc: 'Missiles guidés. Priorité aux aéronefs, efficace aussi sur les véhicules.',
    lv: [
      { dmg: 100, rate: 0.7, range: 4.8, splash: 0.45, frag: 0.6 },
      { cost: 230, dmg: 155, rate: 0.85, range: 5.2, splash: 0.5, frag: 0.7 },
      { cost: 400, dmg: 235, rate: 1.0, range: 5.6, splash: 0.55, frag: 0.75 }
    ],
    A: {
      name: 'Patriot PAC-3',
      cost: 900,
      dmg: 980,
      rate: 0.55,
      range: 8.0,
      splash: 0.9,
      frag: 1.3,
      desc: 'Intercepteur lourd à très longue portée.'
    },
    B: { name: 'Essaim', cost: 820, dmg: 170, rate: 3.2, range: 5.6, splash: 0.5, frag: 0.7, desc: 'Nuée de missiles courte portée.' }
  },
  emp: {
    name: 'Micro-ondes ADS',
    short: 'Micro-ondes',
    cost: 230,
    kind: 'aura',
    dt: 'energy',
    air: true,
    ground: true,
    turn: 1.5,
    soft: 0.24,
    desc: 'Ondes millimétriques : ralentit tous les ennemis à portée et les grille lentement.',
    lv: [
      { slow: 0.3, dps: 20, range: 2.2 },
      { cost: 170, slow: 0.38, dps: 35, range: 2.4 },
      { cost: 300, slow: 0.45, dps: 60, range: 2.6 }
    ],
    A: { name: 'Réseau phasé', cost: 680, slow: 0.54, dps: 120, range: 3.2, desc: 'Champ large et ralentissement massif.' },
    B: {
      name: 'Impulsion IEM',
      cost: 700,
      slow: 0.42,
      dps: 75,
      range: 2.8,
      pulse: 5,
      pulseStun: 1.4,
      pulseDmg: 400,
      desc: 'Paralyse périodiquement toute la zone.'
    }
  },
  gatling: {
    name: 'Phalanx CIWS',
    short: 'Phalanx',
    cost: 380,
    kind: 'bullet',
    dt: 'bullet',
    air: true,
    ground: true,
    turn: 11,
    airMult: 1.7,
    spinup: 0.7,
    desc: 'Six tubes de 20 mm guidés par radar. Mur de plomb contre drones et hélicoptères.',
    lv: [
      { dmg: 9, rate: 18, range: 3.2, pierce: 1 },
      { cost: 270, dmg: 13, rate: 20, range: 3.4, pierce: 1 },
      { cost: 450, dmg: 18, rate: 23, range: 3.6, pierce: 1 }
    ],
    A: { name: 'Double Phalanx', cost: 980, dmg: 21, rate: 42, range: 3.8, desc: 'Deux rotors, 2 500 coups minute.' },
    B: {
      name: 'Goalkeeper 30 mm',
      cost: 1050,
      dmg: 62,
      rate: 15,
      range: 4.4,
      dt: 'ap',
      splash: 0.3,
      frag: 0.4,
      desc: 'Obus de 30 mm perforants, portée accrue.'
    }
  },
  drone: {
    name: 'Drones Switchblade',
    short: 'Drones',
    plur: true,
    cost: 420,
    kind: 'missile',
    dt: 'he',
    air: false,
    ground: true,
    drone: true,
    turn: 3,
    speed: 3.6,
    mode: 'cluster',
    soft: 0.6,
    desc: 'Munitions rôdeuses : elles tournent au-dessus du champ de bataille puis piquent sur un groupe.',
    lv: [
      { dmg: 270, rate: 0.34, range: 6.0, splash: 0.85, frag: 1.2 },
      { cost: 300, dmg: 410, rate: 0.38, range: 6.4, splash: 0.9, frag: 1.3 },
      { cost: 520, dmg: 610, rate: 0.42, range: 6.8, splash: 0.95, frag: 1.4 }
    ],
    A: {
      name: 'Switchblade 600',
      cost: 1100,
      dmg: 1700,
      rate: 0.36,
      range: 9.5,
      splash: 1.1,
      frag: 1.6,
      dt: 'ap',
      desc: 'Charge antichar lourde, portée accrue de 40 %.'
    },
    B: { name: 'Nuée', cost: 1050, dmg: 360, rate: 1.7, range: 7.0, splash: 0.85, frag: 1.2, desc: 'Un essaim permanent au-dessus de la route.' }
  },
  laser: {
    name: 'Laser HELIOS',
    short: 'Laser',
    cost: 480,
    kind: 'beam',
    dt: 'energy',
    air: true,
    ground: true,
    turn: 7,
    soft: 1.5,
    desc: 'Laser haute énergie. Les dégâts montent tant que le faisceau reste sur la cible.',
    lv: [
      { dps: 90, range: 3.6, ramp: 2.2 },
      { cost: 340, dps: 145, range: 3.8, ramp: 2.5 },
      { cost: 560, dps: 230, range: 4.1, ramp: 2.8 }
    ],
    A: { name: 'Triple faisceau', cost: 1200, dps: 245, range: 4.3, ramp: 2.6, beams: 3, desc: 'Trois cibles traitées en même temps.' },
    B: { name: 'Mégajoule', cost: 1300, dps: 470, range: 4.8, ramp: 4.5, armorPen: 0.6, desc: 'Fait fondre les engins les plus lourds.' }
  },
  mlrs: {
    name: 'Roquettes GMLRS',
    short: 'GMLRS',
    fem: true,
    plur: true,
    cost: 560,
    kind: 'rocket',
    dt: 'he',
    air: false,
    ground: true,
    turn: 2,
    minRange: 2.0,
    speed: 5,
    mode: 'cluster',
    soft: 0.55,
    desc: 'Salves de roquettes qui saturent une zone entière du chemin.',
    lv: [
      { dmg: 185, rate: 0.16, salvo: 6, range: 6.8, splash: 0.85, frag: 1.15, spread: 0.75 },
      { cost: 400, dmg: 285, rate: 0.18, salvo: 6, range: 7.2, splash: 0.9, frag: 1.25, spread: 0.7 },
      { cost: 680, dmg: 420, rate: 0.2, salvo: 6, range: 7.6, splash: 0.95, frag: 1.3, spread: 0.7 }
    ],
    A: {
      name: 'Déluge GMLRS',
      cost: 1350,
      dmg: 450,
      rate: 0.22,
      salvo: 12,
      range: 8.2,
      splash: 1.0,
      frag: 1.35,
      spread: 1.0,
      desc: 'Douze roquettes par salve.'
    },
    B: {
      name: 'ATACMS',
      cost: 1500,
      dmg: 6000,
      rate: 0.12,
      salvo: 1,
      range: 11,
      splash: 1.7,
      frag: 2.8,
      spread: 0,
      desc: 'Un missile balistique, un cratère.'
    }
  },
  radar: {
    name: 'Station radar',
    short: 'Radar',
    fem: true,
    cost: 260,
    kind: 'support',
    dt: 'energy',
    air: false,
    ground: false,
    turn: 0,
    desc: 'Améliore les tours voisines (dégâts, portée) et révèle les ennemis furtifs.',
    lv: [
      { range: 2.3, bDmg: 0.12, bRange: 0.08 },
      { cost: 220, range: 2.5, bDmg: 0.18, bRange: 0.11 },
      { cost: 380, range: 2.8, bDmg: 0.25, bRange: 0.14 }
    ],
    A: { name: 'Radar AESA', cost: 850, range: 3.6, bDmg: 0.35, bRange: 0.2, desc: 'Grande couverture, bonus maximal.' },
    B: {
      name: 'Centre de commandement',
      cost: 850,
      range: 2.9,
      bDmg: 0.25,
      bRange: 0.14,
      bRate: 0.2,
      bounty: 0.25,
      desc: 'Cadence accrue et primes plus élevées à portée.'
    }
  },
  rail: {
    name: 'Railgun',
    short: 'Railgun',
    cost: 950,
    kind: 'rail',
    dt: 'ap',
    air: true,
    ground: true,
    turn: 2.6,
    mode: 'strong',
    desc: 'Projectile hypersonique qui traverse toute une colonne.',
    lv: [
      { dmg: 930, rate: 0.26, range: 7.0, armorPen: 0.4 },
      { cost: 700, dmg: 1430, rate: 0.29, range: 7.5, armorPen: 0.5 },
      { cost: 1100, dmg: 2200, rate: 0.32, range: 8.0, armorPen: 0.6 }
    ],
    A: { name: 'Hypervélocité', cost: 2200, dmg: 6000, rate: 0.3, range: 11, armorPen: 0.85, desc: 'La puissance de feu ultime.' },
    B: { name: 'Double rail', cost: 2100, dmg: 1950, rate: 0.95, range: 8.0, armorPen: 0.6, desc: 'Deux canons alternés.' }
  }
};
export const TOWER_ORDER = [
  'mg',
  'cannon',
  'minigun',
  'sniper',
  'flame',
  'mortar',
  'javelin',
  'missile',
  'emp',
  'gatling',
  'radar',
  'drone',
  'laser',
  'mlrs',
  'rail'
];

// Pièges posés sur la route
export const TRAPS = {
  mine: {
    name: 'Champ de mines',
    short: 'Mines',
    cost: 70,
    desc: 'Six charges antichar à poser sur la route.',
    charges: 6,
    dmg: 170,
    splash: 0.75,
    frag: 1.1,
    dt: 'he'
  },
  wire: {
    name: 'Barbelés',
    short: 'Barbelés',
    cost: 50,
    desc: 'À poser sur la route : ralentit l’infanterie de moitié, usés par les véhicules.',
    hp: 60,
    slowInf: 0.55,
    slowVeh: 0.2,
    radius: 0.62
  }
};
export const TRAP_ORDER = ['mine', 'wire'];

export const MODES = {
  first: 'Premier',
  last: 'Dernier',
  strong: 'Plus fort',
  weak: 'Plus faible',
  close: 'Plus proche',
  air: 'Aérien',
  cluster: 'Groupe'
};
export const MODE_ORDER = ['first', 'last', 'strong', 'weak', 'close', 'air', 'cluster'];

export function towerStats(type, level, branch) {
  const T = TOWERS[type];
  const b = { ...T.lv[Math.min(level, 3) - 1] };
  const s = level >= 4 && branch ? { ...b, ...T[branch] } : b;
  s.dt = s.dt || T.dt;
  return s;
}
export function upgradeCost(type, level, branch) {
  const T = TOWERS[type];
  if (level < 3) return T.lv[level].cost;
  if (level === 3) return T[branch || 'A'].cost;
  return Infinity;
}
