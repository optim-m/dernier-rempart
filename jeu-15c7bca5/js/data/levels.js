// Campagne : 10 théâtres x 5 cartes. Grille 11 colonnes (x, 0-10) x 19 rangées (z, 0-18) ; la case (0,0) est en haut à gauche.
// Champs d'une carte :
//  paths  : routes, du point d'arrivée des ennemis au QG. « x z, x z » ; « @cx cz rx rz a0 a1 [rx1 rz1] » = arc (degrés, 0 = droite, 90 = bas)
//  curvy  : routes sinueuses ; radius : rayon des coins (routes droites) ; inner : routes qui naissent sur la carte (plage, quai)
//  hq     : quartier général, hqrot : son orientation ; pool : [type, vague d'apparition] ; f : résistance des ennemis (tableau F)
//  water, relief, tunnels, fields : voir sim/map.js ; set : décor imposé [modèle, x, z, angle] ou
//           [modèle, x, z, angle, X, Z] : affiché en X, Z, mais l'emprise (cases interdites) reste celle de x, z, pour les parties enregistrées ; blk : densité des obstacles
//  skin   : retouches du thème pour cette carte (voir skinOf dans data/themes.js)
export const GRID = { W: 11, H: 19 };
export const THEMES = {
  foret: { name: 'Forêt des Ardennes', short: 'Forêt', sub: 'Sous-bois, brume et chemins de terre' },
  cote: { name: 'Côte turquoise', short: 'Côte', sub: 'Lagon, palmiers et débarquement' },
  desert: { name: 'Grand Erg', short: 'Désert', sub: 'Dunes, oueds et colonnes blindées' },
  automne: { name: 'Vallée rousse', short: 'Automne', sub: 'Érables en feu, moissons et villages' },
  neige: { name: 'Cercle polaire', short: 'Neige', sub: 'Cols enneigés et lacs gelés' },
  canyon: { name: 'Canyon rouge', short: 'Canyon', sub: 'Mesas, gorges et tunnels' },
  ville: { name: 'Cité assiégée', short: 'Ville', sub: 'Avenues en ruine, combats de nuit' },
  cerisiers: { name: 'Mont des cerisiers', short: 'Cerisiers', sub: 'Rizières, pagodes et pétales roses' },
  jungle: { name: 'Delta émeraude', short: 'Jungle', sub: 'Moiteur, temples et embuscades' },
  volcan: { name: 'Terres de cendre', short: 'Volcan', sub: 'Lave, cendres et assaut final' }
};
export const THEME_ORDER = ['foret', 'cote', 'desert', 'automne', 'neige', 'canyon', 'ville', 'cerisiers', 'jungle', 'volcan'];

// --- petites notations pour garder chaque carte lisible
const num = s => (isNaN(s) ? s : +s);
/** « mot 1 2, mot 3 4 » -> [['mot', 1, 2], ['mot', 3, 4]] */
const T = s =>
  s
    .split(',')
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => p.split(/\s+/).map(num));
/** points d'un tracé ; « @cx cz rx rz a0 a1 [rx1 rz1] » : arc d'ellipse, en spirale si les rayons d'arrivée diffèrent */
const P = s =>
  T(s).flatMap(p => {
    if (String(p[0])[0] !== '@') return [p];
    const [c, cz, rx, rz, a0, a1, r1 = rx, z1 = rz] = [+p[0].slice(1), ...p.slice(1)],
      n = Math.max(2, Math.round(Math.abs(a1 - a0) / 28));
    return Array.from({ length: n + 1 }, (_, i) => {
      const k = i / n,
        a = ((a0 + (a1 - a0) * k) * Math.PI) / 180;
      return [c + (rx + (r1 - rx) * k) * Math.cos(a), cz + (rz + (z1 - rz) * k) * Math.sin(a)];
    });
  });
const river = (w, s) => ({ t: 'river', w, pts: P(s) }),
  poly = (s, o) => ({ t: 'poly', pts: P(s), ...o }),
  lake = (x, z, rx, rz, o) => ({ t: 'lake', c: [x, z], r: [rx, rz], ...o }),
  /** mare aux bords irréguliers */
  pond = (x, z, rx, rz, k) => ({
    t: 'poly',
    pts: Array.from({ length: 8 }, (_, i) => {
      const a = (i * Math.PI) / 4,
        q = 1 + 0.17 * Math.sin(i * 2.4 + k * 1.7) + 0.07 * Math.cos(i * 4.1 + k);
      return [x + rx * q * Math.cos(a), z + rz * q * Math.sin(a)];
    })
  }),
  isle = (x, z, rx, rz) => ({ c: [x, z], r: [rx, rz] }),
  hill = (x, z, rx, rz, h, o) => ({ c: [x, z], r: [rx, rz], h, ...o }),
  /** cultures : « type x z largeur hauteur angle » */
  crop = (s, solid) => T(s).map(([t, x, z, w, h, rot = 0]) => ({ t, x, z, w, h, rot, ...(solid ? { solid: true } : null) })),
  bore = (s, h) => {
    const [from, to] = P(s);
    return { from, to, h };
  };
const map = (name, time, waves, money, seed, o) => ({ name, time, waves, money, seed, blk: 0.09, water: [], set: [], ...o, paths: o.paths.map(P) });

const CAMPAIGN = {
  // ================================================================= FORÊT
  foret: [
    // grand S paisible entre une ferme et ses blés
    map('La lisière', 'jour', 8, 420, 11, {
      tuto: true,
      curvy: true,
      paths: ['5.4 -7, 5.4 -1, 4.4 1.8, 1.6 3.6, 1.2 6.4, 4 8, 7.6 8.9, 9 11.4, 7.6 13.8, 5.2 14.8, 5 16.6'],
      hq: [5, 17.6],
      fields: crop('ble 8 5.9 3.6 2.8 12, ble 2 12 3.2 3.4 -8'),
      set: T('house1 8.4 2 245 8.3 2, tent1 1 16.6 60 0.9 16.9, haybale1 9.4 5 30, haybale1 1 10.8 80, tractor1 6.6 5.4 100 7 5.2, log1 10 15.6 20'),
      pool: T('soldat 1, eclaireur 3, jeep 6')
    }),
    // éclair : trois grandes diagonales entre les piles de bois
    map('La scierie', 'matin', 9, 450, 23, {
      radius: 1.3,
      paths: ['1.6 -7, 1.6 0.4, 8.8 4.6, 1.2 8.8, 8.8 13, 5 15.4, 5 16.6'],
      hq: [5, 17.6],
      set: T(
        'barn1 2.4 4.6 65 1.3 4.9, log1 4.8 4.9 30, log1 0.4 6.3 100, log1 7.4 8.2 15, log1 7.4 8.9 15, log1 7.4 9.6 15, log1 9.4 7.6 105, house1 8.4 1.2 230 8.1 0.7, watchtower1 9.8 10.4 10 10 10.4, log1 1.2 12.2 60, log1 1.9 12.7 60, tent1 2.2 15 10 2.5 14.6, tractor1 5.2 9 250 5 9'
      ),
      pool: T('soldat 1, eclaireur 2, jeep 4')
    }),
    // la route franchit trois fois la rivière
    map('Le gué', 'azur', 10, 480, 37, {
      curvy: true,
      paths: ['8.6 -7, 8.6 -1, 8.3 2, 5.2 3.9, 1.8 5.2, 1.6 7.8, 5 9, 8.5 10.2, 8.6 12.7, 5.4 13.9, 2.8 14.9, 2.6 16.6'],
      hq: [2.6, 17.6],
      water: [river(1.5, '-7 -13, -1 -7, 3.4 -2, 5.6 2, 4.7 6, 5.3 10, 5 14, 7.4 17.4, 9 22, 12 32')],
      set: T(
        'house1 1.6 1.6 130 -0.8 0.5, boat1 5.1 6.8 10, log1 9.6 6.4 40, watchtower1 9.8 15 0 9.4 14.8, haybale1 0.4 10.4 30, tent1 1.6 12 130 2 12'
      ),
      pool: T('soldat 1, jeep 2, eclaireur 4, truck 5, blinde 6')
    }),
    // sablier : deux routes se croisent en X
    map('Le carrefour', 'dore', 11, 520, 41, {
      radius: 1.6,
      paths: ['1.4 -7, 1.4 1.2, 8.6 8.8, 8.6 12.6, 5 15, 5 16.6', '8.6 -7, 8.6 1.2, 1.4 8.8, 1.4 12.6, 5 15, 5 16.6'],
      hq: [5, 17.6],
      set: T(
        'bunker_old 5 10.6 180, tank_wreck 5 0.8 0 5.2 0.4, car_wreck 0.6 4.4 70, hedgehog1 7.4 5 20, hedgehog1 2.6 5 60, tent1 9.4 5 230 9 5, church1 5 -2.6 0'
      ),
      pool: T('soldat 1, eclaireur 2, jeep 3, blinde 4, truck 5, drone 6, medic 8')
    }),
    // spirale : l'ennemi fait le tour complet de la clairière avant de plonger au centre
    map('La percée', 'brume', 13, 560, 53, {
      curvy: true,
      boss: 'boss_tank',
      paths: ['0.8 -7, 0.8 0, @5.1 9 4.3 7 180 -60, @5.6 9 3.6 6.9 -85 -262 1.8 3.5, 6.8 11.7, 6.2 10.2'],
      hq: [5.9, 8.9],
      hqrot: 0,
      set: T(
        'bunker_old 5 0 180 5 -0.5, hedgehog1 0.6 15.6 0, tank_wreck 9.6 0.4 70, watchtower1 0.4 17.6 0, hedgehog1 8.4 16.8 40, tent1 10.2 15.4 200'
      ),
      pool: T('soldat 1, jeep 2, eclaireur 3, blinde 4, medic 6, drone 5, apc 8')
    })
  ],
  // ================================================================= CÔTE
  cote: [
    // débarquement : trois barges ouvrent leur rampe sur la plage
    map('La plage aux tamaris', 'azur', 11, 560, 311, {
      curvy: true,
      inner: [0, 1, 2],
      paths: [
        '1.6 0.6, 1.6 2, 1.4 4.6, 2.6 7.4, 1.6 10.4, 2.8 13.4, 5 15.2, 5 16.6',
        '5 1, 5 2.4, 4.8 4.6, 2.6 7.4, 1.6 10.4, 2.8 13.4, 5 15.2, 5 16.6',
        '8.4 0.6, 8.4 2, 8.8 4.6, 7 7.4, 8.6 10.6, 7.4 13.6, 5 15.2, 5 16.6'
      ],
      hq: [5, 17.6],
      water: [poly('-20 -20, 30 -20, 30 2, 15 3, 9 2.4, 5 3, 1 2.3, -5 3, -20 2')],
      set: T(
        'landing1 1.6 0.6 0, landing1 5 1 0, landing1 8.4 0.6 0, hedgehog1 0 3.8 10, hedgehog1 3.2 3.8 40, hedgehog1 6.6 3.8 70, hedgehog1 10.2 3.9 20, bunker_old 5 11 225 4.9 11.1, beachhut1 9.8 16 250, beachhut1 0.6 15.6 100, boat1 11.6 -1.4 30'
      ),
      pool: T('soldat 1, eclaireur 2, jeep 3, truck 4, blinde 5, medic 6, drone 7')
    }),
    // un C autour du lagon, puis la digue jusqu'à l'îlot du QG
    map('Le lagon de Nacre', 'dore', 12, 580, 313, {
      curvy: true,
      paths: ['9 -7, 9 -0.4, 6.6 1.8, 3.2 2.8, 1.4 5.6, 1.3 9.6, 2.6 13.4, 5.6 15.6, 8.2 14.8, 8.4 12.2, 7.6 10.2'],
      hq: [7.4, 9.1],
      hqrot: 0,
      water: [poly('3.6 9, 4.4 5.6, 7.4 3.9, 11 3, 17 3, 18 10, 16 14.6, 11 13.8, 6.6 13.2', { isles: [isle(7.4, 8.8, 2, 2)] })],
      set: T(
        'beachhut1 1 1 120, beachhut1 3 0.4 150 3 -0.9, boat1 5.6 6.2 60, boat1 10.4 6 100, pier1 4.4 11 250, umbrella1 2.7 7.4 0, umbrella1 2.8 9.6 0, beachhut1 9.6 17 310 10.9 17.1, lantern1 6 13.9 0'
      ),
      pool: T('soldat 1, jeep 2, eclaireur 3, drone 4, blinde 5, apc 7, medic 8')
    }),
    // trois îles reliées par des ponts
    map('Les trois sœurs', 'azur', 12, 600, 317, {
      curvy: true,
      paths: ['-7 1.6, -1 1.6, 3 1.2, 7 1.6, 8.8 3.6, 8.6 6.4, 6 8, 3 8.4, 1.4 10.2, 1.6 13, 4 14.4, 7.6 14, 8.6 15.4, 8.4 16.6'],
      hq: [8.4, 17.6],
      water: [
        {
          t: 'sea',
          isles: [
            { pts: P('0 -0.8, 5 -1.4, 10 -0.6, 11 2, 10 4.4, 5 3.9, 1 4.1, -0.7 1.8') },
            { pts: P('0 6.8, 4 5.9, 8.4 6.1, 10.7 7, 10.8 9.6, 8 10.8, 4 11.2, 0.4 11.6, -0.8 9.4') },
            { pts: P('0 13.6, 3 12.9, 7 12.6, 10.6 13, 11.4 16, 10.4 19.4, 5 19.8, 0 19, -0.9 16') }
          ]
        }
      ],
      set: T(
        'beachhut1 1.4 3 90, boat1 3.6 4.9 80, boat1 6 11.9 100, beachhut1 9.4 9 260 9.4 9.6, lighthouse1 1 17.4 0 1 18.5, pier1 11 1 90, umbrella1 5.6 3.2 0, village1 5 17.6 0 5 18.6, boat1 -2 7 20'
      ),
      pool: T('soldat 1, eclaireur 2, drone 3, jeep 3, truck 4, blinde 5, medic 6, apc 7')
    }),
    // corniche : la route longe la mer puis disparaît sous la falaise
    map('La corniche du Phare', 'rose', 13, 640, 331, {
      curvy: true,
      paths: ['2.6 -7, 2.6 -1, 4.4 1.6, 6.4 3.6, 5 5.6, 2.2 6.6, 1 8.6, 2.2 10.6, 5.2 11, 7.6 12.2, 7 14.6, 4.2 15.2, 3 16.6'],
      hq: [2.8, 17.6],
      water: [poly('9 -20, 8.4 -4, 7.8 0, 8.6 3.4, 7.4 5.6, 8.4 7, 10.6 7.4, 11 9.6, 9.6 10.8, 9.6 13, 10.2 17, 9.4 22, 9 36, 34 36, 34 -20')],
      relief: [hill(0, 8.5, 5.2, 3.6, 0.9, { sq: 3 })],
      tunnels: [bore('4.2 6, 3.4 10.9', 1.05)],
      set: T(
        'lighthouse1 9.2 8.8 0, boat1 10.4 2 20, village2 0.6 1.8 90 0 1.8, boat1 11 14 160, umbrella1 7.2 9.6 0, village1 0.4 14.4 50 -0.8 14.5, church1 -1.8 4.6 90'
      ),
      pool: T('soldat 1, jeep 2, eclaireur 3, blinde 4, drone 4, apc 6, medic 6, uav 8')
    }),
    // quais à angles droits : un convoi par la route, un cargo qui se vide sur le quai
    map('Port-Vermeil', 'soir', 15, 680, 337, {
      boss: 'boss_heli',
      inner: [1],
      paths: ['6 -7, 6 1, 1.4 1, 1.4 8.6, 8.6 8.6, 8.6 14.6, 4 14.6, 4 16.6', '5 4.8, 1.4 4.8, 1.4 8.6, 8.6 8.6, 8.6 14.6, 4 14.6, 4 16.6'],
      hq: [4, 17.6],
      water: [poly('4.4 3, 30 3, 30 6.6, 4.4 6.6', { sharp: true }), poly('-20 10.6, 6.4 10.6, 6.4 12.6, -20 12.6', { sharp: true })],
      set: T(
        'landing1 5.4 4.8 270, crane1 8 0 0, crane1 2.3 15.8 180 2.4 15.8, container2 10 0.9 0 10 0.7, container2 10 -1 0, container1 3.6 -0.8 90, container2 0.2 14 0, container1 0.2 15.8 10, container1 6.6 16.8 40, boat1 9 4.6 90, boat1 1 11.6 270, billboard1 10 16.4 180 10.3 16.5'
      ),
      pool: T('soldat 1, eclaireur 2, jeep 2, drone 3, truck 4, apc 5, blinde 5, uav 7, medic 7, tank 10')
    })
  ],
  // ================================================================= DÉSERT
  desert: [
    // Z géant au milieu des puits
    map('La route du pétrole', 'jour', 13, 620, 61, {
      radius: 1.6,
      blk: 0.07,
      paths: ['-7 1.4, 9 1.4, 1.2 12.4, 1.2 14.4, 8 14.4, 8 16.6'],
      hq: [8, 17.6],
      set: T(
        'pumpjack1 1.6 4 40, pumpjack1 4 4 200, pumpjack1 8.6 7 160, pumpjack1 7 10.4 20, pumpjack1 2.4 8 90, oiltank1 9.4 11.4 0, oiltank1 9.4 9.4 0, pipes1 4.6 12.6 90, watertower1 1 17.4 0 1 18'
      ),
      pool: T('soldat 1, jeep 1, truck 2, eclaireur 3, apc 4, drone 5, tank 7')
    }),
    // vallée de l'oued : la route et le torrent s'entrelacent entre deux falaises
    map('L’oued', 'dore', 13, 640, 67, {
      curvy: true,
      paths: ['2.6 -7, 2.6 -1, 3.6 1.6, 6.8 2.8, 8.4 5, 7.2 7.2, 4 8.2, 1.8 10, 2.2 12.6, 5 13.8, 7.6 14.8, 8 16.6'],
      hq: [8, 17.6],
      water: [river(1, '8.4 -16, 7.6 -3, 6 0.6, 4.8 3, 4.6 5.4, 6 8.4, 6.6 10.6, 5 13, 3.6 15.4, 2.6 19, 0 34')],
      relief: [hill(-2.6, 6, 4.2, 12, 0.75, { sq: 4 }), hill(12.4, 9, 3.4, 13, 0.75, { sq: 4 })],
      set: T(
        'adobe1 -1.6 3.6 90, adobe2 -1.4 6.4 40, adobe2 11.6 11 250, adobe1 11.8 8.4 270, watertower1 9.4 1.6 0, tent1 8.6 10.6 180 8.6 10.5, tank_wreck 0.8 16.4 85 0.4 16.4, adobe2 1.4 4.6 100 1.5 4.8'
      ),
      pool: T('soldat 1, eclaireur 2, jeep 2, truck 3, blinde 4, apc 5, drone 5, medic 6, commando 8, tank 8')
    }),
    // le convoi se sépare pour contourner le lac
    map('L’oasis', 'azur', 14, 660, 71, {
      curvy: true,
      blk: 0.06,
      paths: [
        '5 -7, 5 -1, 3.4 0.8, 1.4 3, 0.9 6.4, 1.6 9.8, 3.6 12, 6 13, 7.4 14.4, 6.2 15.8, 5 16.6',
        '5 -7, 5 -1, 6.6 0.8, 8.6 3, 9.2 6.4, 9 10, 8.4 12.4, 7.4 14.4, 6.2 15.8, 5 16.6'
      ],
      hq: [5, 17.6],
      water: [poly('4.8 3.4, 6.6 4.4, 6.9 6.8, 6.4 9.4, 4.8 10, 3.3 8.2, 3.5 5.8, 3.5 4.2')],
      set: T(
        'adobe1 9.4 0.6 200, adobe2 0.8 0.6 140 0.7 0.7, adobe2 11 2.8 240, tent1 6.8 11.4 260, watertower1 9.8 15.6 0, adobe1 1.4 14.4 80 1.5 14.7, adobe2 3 16.4 90 2.8 16.8, boat1 5 7 30'
      ),
      pool: T('soldat 1, jeep 2, eclaireur 3, uav 5, apc 5, blinde 6, repair 8, tank 8, commando 9')
    }),
    // QG au centre, deux bras qui s'enroulent en sens opposé
    map('Double front', 'midi', 14, 700, 79, {
      radius: 2.2,
      blk: 0.07,
      paths: ['-7 1.8, 9 1.8, 9 12.6, 5 12.6, 5 10.4', '17 16.2, 1 16.2, 1 5.4, 5 5.4, 5 7.6'],
      hq: [5, 9],
      set: T(
        'watertower1 6.8 3.8 0, tank_wreck 3 14.4 130, adobe2 1.4 3.6 90, adobe1 8.6 14.4 270, tank_wreck 6.9 6.6 0 6.8 6.5, hedgehog1 3.1 11 0, hedgehog1 6.9 9 30, adobe1 11.6 6 270'
      ),
      pool: T('soldat 1, jeep 1, truck 2, apc 4, eclaireur 3, drone 4, tank 6, medic 6, repair 8, uav 8, heli 11')
    }),
    // deux colonnes avancent de front, un terre-plein entre les deux
    map('Colonne blindée', 'tempete', 16, 740, 83, {
      boss: 'boss_launcher',
      radius: 1.2,
      blk: 0.07,
      paths: ['3 -7, 3 3, 9 3, 9 13, 5 13, 5 15, 4 16, 4 16.6', '1 -7, 1 5, 7 5, 7 11, 3 11, 3 15, 4 16, 4 16.6'],
      hq: [4, 17.6],
      set: T(
        'oiltank1 6 0.6 0, tank_wreck 8.4 0.8 90, tank_wreck 3.4 8 155 2.9 8.2, tank_wreck 7.6 16 310 10.5 16.3, pumpjack1 1 8.4 60, oiltank1 0.8 12.4 0 0.4 12.4, watertower1 10 17.2 0'
      ),
      pool: T('jeep 1, soldat 1, truck 2, apc 3, blinde 4, drone 4, tank 5, repair 7, heli 10, heavy 12')
    })
  ],
  // ================================================================= AUTOMNE
  automne: [
    // ruban : la route boucle autour du moulin et se recoupe
    map('Le moulin de Valombre', 'dore', 14, 700, 341, {
      curvy: true,
      paths: ['-7 14.6, -1 14.4, 2 13.8, 5 12.4, 8 10, 9 6.6, 7.6 3.2, 5 2, 2.4 3.2, 1 6.6, 2 10, 5 12.4, 7.6 14.2, 8.4 16.6'],
      hq: [8.4, 17.6],
      relief: [hill(5, 6.8, 2.3, 2.8, 0.55, { sq: 2.2 })],
      fields: crop('ble 1.4 17.2 4.4 2.4 0, tournesol 5.4 16.6 2.2 3 0, labour 1 0.6 4 2.2 -10, ble 9.4 0.8 3 2.4 10'),
      set: T(
        'windmill1 5 6.6 200, haybale1 0.6 17.4 20, haybale1 2.4 16.6 70 2.4 16.8, haybale1 9.4 1 0, tractor1 5.4 16.8 30, house1 0.8 0.8 110 0.7 0.7, haybale1 9.8 13 30 10 12.8'
      ),
      pool: T('soldat 1, eclaireur 2, jeep 2, blinde 3, truck 3, drone 5, medic 5, apc 6, tank 8')
    }),
    // trois ponts autour du confluent de deux rivières
    map('Le confluent', 'matin', 14, 720, 347, {
      curvy: true,
      paths: ['-7 6.4, -1 6.4, 1.6 5, 3.4 2.4, 6 1.8, 8.4 3.6, 9.2 7, 8.8 10.6, 6.6 13, 3.6 13.4, 1.6 14.6, 1.6 16.6'],
      hq: [1.6, 17.6],
      water: [
        river(1.3, '-9 -9, -1 -1.6, 1.6 2.4, 3.4 5.4, 4.8 8.4, 5 11, 5.2 14, 6.4 17, 6 22, 7 34'),
        river(1.3, '14 -8, 9 -1.4, 7.2 2.6, 6.2 5.4, 4.8 8.4')
      ],
      fields: crop('ble 8.8 15.6 3.6 3.4 8, labour 1.6 10.4 2.6 3 0'),
      set: T(
        'haybale1 4.9 3.8 10 5 4, haybale1 4.6 0.2 60, village1 -1.6 10.6 90, house1 1.4 9.6 95 4.6 8.9, haybale1 8 15 20, haybale1 9.6 16.4 60, tractor1 1.8 11.6 0, church1 11.6 4 280 11.7 4.1, boat1 5 10 0, haybale1 7 9 20'
      ),
      pool: T('soldat 1, jeep 2, eclaireur 2, blinde 4, drone 4, apc 5, medic 6, commando 7, tank 8, uav 9')
    }),
    // trois routes de campagne convergent sur le village
    map('Saint-Aubin-des-Moissons', 'azur', 15, 760, 349, {
      radius: 1.4,
      paths: [
        '-7 0.4, 0 1.6, 5 9.2, 5 11, 8.4 12.4, 8.4 14.4, 5 15.6, 5 16.6',
        '5 -7, 5 11, 8.4 12.4, 8.4 14.4, 5 15.6, 5 16.6',
        '17 0.4, 10 1.6, 5 9.2, 5 11, 8.4 12.4, 8.4 14.4, 5 15.6, 5 16.6'
      ],
      hq: [5, 17.6],
      fields: crop('ble 1.2 13.6 4 5 -14, tournesol 9.8 9.4 2.4 3.6 0, labour 0.4 7.4 2.6 3 -30'),
      set: T(
        'church1 1.8 9.4 90 2 9.4, village1 8.4 7.6 270 8.6 7.5, village2 7 2.2 150 7.1 2.5, village1 3 2.2 180 3.1 2.4, haybale1 1 13 0, haybale1 2.2 15 10 2 15, tractor1 0.6 16 100, haybale1 9.8 17 0'
      ),
      pool: T('soldat 1, eclaireur 1, jeep 2, blinde 3, truck 3, apc 5, medic 5, drone 5, tank 7, commando 8, repair 9')
    }),
    // lacets en biais sur les terrasses du vignoble
    map('Les coteaux d’octobre', 'dore', 15, 780, 353, {
      curvy: true,
      paths: [
        '17 -2, 11 -1, 6 0.8, 1.8 2.6, 1 4.6, 3 5.8, 6.6 5, 9 5.2, 9.4 7.4, 7 9, 3.4 10.2, 1 11.8, 1.6 13.8, 4.4 14, 7.4 13.2, 9 14.4, 8.4 16.6'
      ],
      hq: [8.3, 17.6],
      relief: [
        hill(8.6, 2.6, 4.6, 1.4, 0.9, { rot: -20, sq: 5 }),
        hill(1.4, 8, 4.6, 1.3, 0.6, { rot: -20, sq: 5 }),
        hill(9, 11.4, 3.4, 1.2, 0.35, { rot: -20, sq: 5 })
      ],
      fields: crop('fleurs 8.6 2.8 6 1.2 -20, labour 2 8 6 1.1 -20, fleurs 9 11.4 4 1 -20'),
      set: T('village2 3 -0.6 160, windmill1 9.8 3 220 10 3, house1 4.6 17 50 4.4 18.9, haybale1 1 16.4 0, tractor1 2.4 16.2 80, church1 -1.8 1 100'),
      pool: T('soldat 1, jeep 2, eclaireur 2, blinde 4, drone 4, apc 5, medic 6, uav 7, tank 7, commando 9, heli 11')
    }),
    // tenaille : l'ennemi arrive par le haut et par le bas, l'abbaye tient au milieu
    map('L’abbaye des feuilles mortes', 'brume', 17, 820, 359, {
      boss: 'boss_train',
      curvy: true,
      paths: [
        '9 -7, 9 -0.6, 7.6 1.6, 4 1.4, 1.4 2.4, 1.6 4.6, 5 5.2, 8.4 5.6, 9.2 7.4, 7.6 9, 5.6 9, 3.8 9',
        '9 25, 9 18.6, 7.6 16.4, 4 16.6, 1.4 15.6, 1.6 13.4, 5 12.8, 8.4 12.4, 9.2 10.6, 7.6 9, 5.6 9, 3.8 9'
      ],
      hq: [2.8, 9],
      hqrot: 90,
      set: T(
        'church1 -0.4 9 70 -1 8.9, village1 4.8 3.3 180, village1 4.8 14.7 0, tank_wreck 4.4 7 90 4.5 6.8, bunker_old 5.2 11 200, hedgehog1 10.2 9 0, haybale1 10 3 0, tractor1 10 15 30'
      ),
      pool: T('soldat 1, eclaireur 1, blinde 2, jeep 2, truck 3, medic 4, apc 4, drone 4, commando 6, tank 6, repair 8, uav 8, heavy 12')
    })
  ],
  // ================================================================= NEIGE
  neige: [
    // le col : six lacets serrés, la montagne domine à droite
    map('Le col blanc', 'azur', 15, 760, 89, {
      radius: 1.05,
      paths: ['1.5 -7, 1.5 -0.6, 6.5 0, 6.5 2.1, 1 2.7, 1 4.8, 6.5 5.4, 6.5 7.5, 1 8.1, 1 10.2, 6.5 10.8, 6.5 13, 3 13.6, 3 16.6'],
      hq: [3, 17.6],
      relief: [hill(10.6, 7, 3, 9.4, 1, { sq: 4 })],
      set: T(
        'cabin1 9.6 16.6 280 9.7 16.6, pylon1 8.4 0 0, pylon1 8.4 5 0, pylon1 8.4 10 0, pylon1 8.4 14.6 0, cabin1 6.6 16.6 170 8.3 18.6, tank_wreck 0.6 13 40 -0.9 12.8'
      ),
      pool: T('soldat 1, eclaireur 2, jeep 2, drone 3, blinde 4, apc 5, commando 6, tank 7, uav 8, medic 8')
    }),
    // une colonne longe la rive, l'autre coupe droit sur la glace
    map('Le lac gelé', 'rose', 15, 780, 97, {
      curvy: true,
      paths: ['2.4 -7, 2.4 -1, 1.8 2.4, 0.9 5.6, 0.8 9.6, 1.8 13, 4 15, 5 16.6', '7.6 -7, 7.6 -1, 7.2 2, 5.8 5.4, 5.2 9, 5.8 12.4, 5.8 14.6, 5 16.6'],
      hq: [5, 17.6],
      water: [poly('4 4.2, 7 3.6, 9 5, 9.6 8.2, 8.8 11.4, 6 12.2, 3.8 11.2, 2.9 8.4, 3 5.8', { isles: [isle(7.7, 7.8, 1.25, 1.7)] })],
      set: T(
        'cabin1 9.6 1 220, cabin1 9.4 14 270 9.6 14, log1 9.8 3.2 20, cabin1 0.8 16.6 100 0.5 16.4, watchtower1 4.8 1.4 0 5 -1.2, tank_wreck 7.8 16.8 100 7.4 16.8'
      ),
      pool: T('soldat 1, jeep 2, eclaireur 2, commando 4, uav 5, apc 5, medic 6, tank 7, jammer 9')
    }),
    // triskèle : trois bras s'enroulent autour de la station
    map('Station polaire', 'soir', 16, 840, 101, {
      curvy: true,
      blk: 0.07,
      paths: ['-7 11, @5 9 4.5 8 178 398 1.05 1.05', '17 -1, 11 0, @5 9 4.5 8 -62 158 1.05 1.05', '9.4 25, @5 9 4.5 8 58 278 1.05 1.05'],
      hq: [5, 9],
      set: T(
        'antenna1 1.6 0.8 0, cabin1 6.4 17.8 270, cabin1 0.6 16.8 85 -0.2 16.5, antenna1 9.6 4 0 9.7 4.3, container1 3.4 0 20, pylon1 8.2 13.6 0 8 13.8'
      ),
      pool: T('soldat 1, eclaireur 1, jeep 2, blinde 3, commando 4, drone 4, tank 6, repair 8, heli 10, jammer 11')
    }),
    // grand huit : tout passe deux fois au croisement
    map('Blizzard', 'tempete', 16, 860, 103, {
      curvy: true,
      paths: ['1.4 -7, 1.4 -1, 1.4 3, 2 5.8, 5 9, 8 11.8, 8.4 14, 7 16.4, 4 16.6, 1.8 14.6, 2 12, 5 9, 8.2 6, 8.8 3.4, 7.4 1.2, 5.6 1.4, 5 3'],
      hq: [5, 4.2],
      set: T(
        'tank_wreck 5 12.8 180 5 12.4, pylon1 10 9 0, pylon1 0 9.6 0, cabin1 9.8 17.4 250 9.9 18, tank_wreck 3.2 0.2 100, cabin1 0.2 17.6 30 0.3 18.1, antenna1 9.8 0.4 0'
      ),
      pool: T('soldat 1, jeep 2, blinde 3, eclaireur 4, truck 4, apc 5, medic 6, tank 7, uav 8, commando 9, heli 10, heavy 12')
    }),
    // la forteresse est en haut : l'ennemi monte depuis la vallée
    map('Forteresse de glace', 'aurore', 18, 900, 107, {
      boss: 'boss_wing',
      curvy: true,
      paths: [
        '1.4 25, 1.4 19, 1.6 16, 4 14.2, 7.4 13.2, 9 11.4, 7.8 9.4, 4.4 9, 1.6 7.8, 1.4 5.6, 3.8 4.6, 5 3',
        '9 25, 9 19, 9.2 15, 9 11.4, 7.8 9.4, 4.4 9, 1.6 7.8, 1.4 5.6, 3.8 4.6, 5 3'
      ],
      hq: [5, 1.8],
      hqrot: 0,
      relief: [hill(5, 0.4, 8, 4.4, 0.95, { sq: 5 }), hill(5, 11.4, 2.7, 1.35, 0.85, { sq: 4 })],
      set: T(
        'bunker_old 8 2 30 8 1.9, bunker_old 1.8 1.6 0, antenna1 9.8 0.4 0, hedgehog1 6.6 6.6 0, hedgehog1 8.4 6.8 40, tank_wreck 3.8 16.8 75 3.5 16.9, cabin1 6.6 17.2 0 6.5 18.1'
      ),
      pool: T('soldat 1, jeep 1, drone 3, apc 3, blinde 3, commando 5, tank 5, uav 6, repair 8, heli 10, heavy 11, jammer 12')
    })
  ],
  // ================================================================= CANYON
  canyon: [
    // une seule gorge profonde qui serpente dans le plateau
    map('La gorge du Serpent', 'azur', 16, 820, 367, {
      curvy: true,
      blk: 0,
      paths: ['5.5 -7, 5.5 -1, 7.6 1.6, 8.2 4, 5.5 5.6, 2.4 6.8, 1.6 9.2, 3.6 11, 7 11.4, 8.4 13.4, 6.6 15.2, 5.4 16.6'],
      hq: [5.2, 17.6],
      relief: [hill(5, 8, 24, 30, 1, { sq: 7 })],
      set: T('mesa1 -0.8 1.6 0, arch1 1.5 3.5 30, rock_red1 3.4 14.4 30, joshua1 9.6 0.4 0, joshua1 0.6 13.4 0, rock_red2 5.4 8.4 80, mesa2 14.4 14 0'),
      pool: T('soldat 1, jeep 1, truck 2, apc 3, blinde 4, drone 4, uav 5, tank 6, medic 6, repair 8, heli 10')
    }),
    // un mur de roche percé de trois tunnels, comme une aiguille et son fil
    map('Le mur des Échos', 'jour', 16, 840, 373, {
      radius: 1.6,
      paths: ['1.5 -7, 1.5 14.6, 5 14.6, 5 2.6, 8.5 2.6, 8.5 16.6'],
      hq: [8.5, 17.6],
      relief: [hill(5, 8.6, 16, 3, 1.15, { sq: 8 })],
      tunnels: [bore('1.5 5.6, 1.5 11.6', 1.15), bore('5 5.6, 5 11.6', 1.15), bore('8.5 5.6, 8.5 11.6', 1.15)],
      set: T('mesa2 15 2 0, joshua1 3.4 0.6 0, gasstation1 4 17.4 35 3.9 19, billboard1 6.8 0.4 180'),
      pool: T('soldat 1, eclaireur 1, jeep 1, truck 2, apc 3, commando 4, tank 5, drone 5, repair 7, heavy 10, heli 10')
    }),
    // deux pistes tressées entre trois buttes
    map('Les sentinelles', 'dore', 17, 880, 379, {
      curvy: true,
      paths: [
        '1.8 -7, 1.8 -1, 2.6 1.6, 5 4, 7.8 6.4, 7.8 8.4, 5 10.6, 2.2 12.6, 2.6 14.4, 5 16.6',
        '8.2 -7, 8.2 -1, 7.4 1.6, 5 4, 2.2 6.4, 2.2 8.4, 5 10.6, 7.8 12.6, 7.4 14.4, 5 16.6'
      ],
      hq: [5, 17.6],
      relief: [hill(5, 0.9, 1.9, 1.5, 1.1, { sq: 3 }), hill(5, 7.4, 2, 2, 1.25, { sq: 3 }), hill(5, 13.6, 1.8, 1.7, 1.1, { sq: 3 })],
      set: T('mesa1 -3.2 7.6 0, mesa2 13.7 13.4 0, joshua1 0.3 3.1 0, rock_red1 9.8 3.6 0, joshua1 9.8 9 0, rock_red2 0.2 13 40, arch1 7.9 0.2 -15'),
      pool: T('soldat 1, jeep 1, eclaireur 2, blinde 3, apc 4, uav 4, tank 5, medic 6, heli 10, repair 8, jammer 10')
    }),
    // deux gorges se rejoignent au-dessus du torrent
    map('Le Rio Colère', 'midi', 17, 900, 383, {
      curvy: true,
      blk: 0,
      paths: [
        '1.6 -7, 1.6 -1, 1.5 2, 2.6 5, 5 7, 7 9.2, 6.4 11.6, 3.6 12.8, 2 14.6, 2.4 16.6',
        '17 2.6, 11 2.6, 8.6 3.2, 6.4 5, 5 7, 7 9.2, 6.4 11.6, 3.6 12.8, 2 14.6, 2.4 16.6'
      ],
      hq: [2.4, 17.6],
      water: [river(1, '4.4 -16, 4.4 -3, 4.2 1, 3.9 4, 3.4 7, 4.4 9.6, 7.2 13, 8 15.4, 7.6 20, 9 34')],
      relief: [hill(5, 0.4, 11, 9.6, 1, { sq: 7 })],
      set: T(
        'arch1 1 10 0, mesa2 -3.6 9 0, rock_red2 9.8 14.8 20, joshua1 0.3 13.1 0, mesa1 13.6 10.4 0, joshua1 10 16 0, rock_red1 5.2 16.4 0'
      ),
      pool: T('soldat 1, jeep 1, eclaireur 1, truck 2, apc 3, drone 3, blinde 4, tank 5, commando 6, uav 6, repair 7, heli 10, heavy 10')
    }),
    // un tour complet de la mesa, puis le tunnel qui la traverse
    map('Fort Solitude', 'soir', 19, 940, 389, {
      boss: 'boss_tank',
      curvy: true,
      paths: ['8.8 -7, 8.8 -1, 9.2 3, 9.3 7, 8.4 11.4, 5 13.6, 1.6 11.4, 0.7 7, 1.4 2.6, 3.4 1, 4.9 2.4, 5 4.4, 5 8, 5 13.6, 5 16.6'],
      hq: [5, 17.6],
      relief: [hill(5, 7.6, 3, 4.2, 1.15, { sq: 5 })],
      tunnels: [bore('5 4, 5 11.5', 1.15)],
      set: T('bunker_old 7 0.4 180, mesa2 -4.8 5 0, tank_wreck 1 15.2 355 -1.2 15.6, joshua1 9.6 15.6 0, hedgehog1 3 16.6 0, hedgehog1 7.2 15.6 30'),
      pool: T('soldat 1, jeep 1, apc 2, truck 2, blinde 3, drone 3, tank 4, commando 5, medic 5, uav 6, repair 7, heli 10, heavy 9, jammer 11')
    })
  ],
  // ================================================================= VILLE
  ville: [
    // pavillons : la rue descend en marches d'escalier
    map('Banlieue nord', 'matin', 17, 780, 109, {
      radius: 0.7,
      paths: ['1 -7, 1 2, 4 2, 4 5, 7 5, 7 8, 9.4 8, 9.4 11, 6 11, 6 14, 3 14, 3 16.6'],
      hq: [3, 17.6],
      set: T(
        'house1 6.6 2 180, house1 9.4 4.6 270, house1 1.4 5.2 90 1.4 5.3, house1 4 8 0 4 8.3, gasstation1 2 11.2 90 2 10.9, car_wreck 5.4 6.4 40, shop1 9 14.4 180 11.3 14.5, billboard1 8.8 0 150, bus_wreck 6.4 16.8 100 6.4 19.3, car_wreck 0.6 8 10'
      ),
      pool: T('soldat 1, eclaireur 1, jeep 1, blinde 3, apc 4, drone 4, medic 6, commando 7, tank 7, uav 8, repair 10, heavy 12, jammer 14')
    }),
    // trois avenues parallèles, un front large
    map('L’avenue', 'nuit', 17, 900, 113, {
      radius: 1,
      paths: ['1 -7, 1 14.4, 5 14.4, 5 16.6', '5 -7, 5 16.6', '9 -7, 9 14.4, 5 14.4, 5 16.6'],
      hq: [5, 17.6],
      set: T(
        'ruin2 3 -2.4 0, ruin2 7 -2.4 180, block1 -2 5 90, block1 12 9 270, ruin2 7 6.4 0, ruin2 3 10 180, bus_wreck 3 5 0, car_wreck 7 11 90, car_wreck 3 1.4 20, hedgehog1 7 2 0, billboard1 1.6 17.6 180, streetlight 3 13 0, streetlight 7 13 180'
      ),
      pool: T('soldat 1, jeep 1, eclaireur 1, commando 3, blinde 4, uav 6, apc 6, tank 8, repair 10, jammer 11, heavy 15')
    }),
    // rond-point : trois avenues tournent autour de la fontaine
    map('Place centrale', 'pluie', 18, 940, 127, {
      curvy: true,
      blk: 0.07,
      paths: [
        '5 -7, 5 -1, 4.8 2.2, @5 7 3.4 3.8 -128 -270, 6.6 11.8, 6.8 13.6, 5.4 15, 5 16.6',
        '-7 6, -1 6, 1 7.4, @5 7 3.4 3.8 148 90, 6.6 11.8, 6.8 13.6, 5.4 15, 5 16.6',
        '17 11, 11 10.6, 9.2 9, @5 7 3.4 3.8 4 -270, 6.6 11.8, 6.8 13.6, 5.4 15, 5 16.6'
      ],
      hq: [5, 17.6],
      set: T(
        'fountain1 5 7 45, shop1 1.4 1.6 0, ruin1 9 1.4 330 11.1 1.5, ruin2 1 11.4 120 1 11.3, ruin1 1.4 14.6 120 -1.5 14.9, bus_wreck 9.6 13.4 70 10 13.6, car_wreck 3 12.6 20, rubble1 9.8 5 0, streetlight 3.6 5.6 0, streetlight 6.4 8.6 180'
      ),
      pool: T('soldat 1, eclaireur 1, jeep 1, truck 2, drone 3, blinde 3, apc 4, medic 6, tank 6, commando 9, heli 10, heavy 14, jammer 15')
    }),
    // l'île de la cité : un pont pour y entrer, un pont pour en sortir
    map('Les deux ponts', 'nuit', 18, 980, 131, {
      radius: 1.1,
      paths: ['8.6 -7, 8.6 2.4, 2 2.4, 2 9, 8 9, 8 15, 3 15, 3 16.6', '-7 2.4, 2 2.4, 2 9, 8 9, 8 15, 3 15, 3 16.6'],
      hq: [3, 17.6],
      water: [
        poly('-20 4.6, 30 4.6, 30 13.4, -20 13.4', {
          sharp: true,
          isles: [{ sharp: true, pts: P('-0.6 7, 0.4 6.2, 9.8 6.2, 10.8 7, 10.8 11, 9.8 11.8, 0.4 11.8, -0.6 11') }]
        })
      ],
      set: T(
        'church1 5.4 7.3 90 5 7.3, shop1 4.4 10.7 0, ruin1 5.4 0.4 340 5.3 -0.4, block1 -2.4 -0.4 0, ruin2 5.4 17.4 180, boat1 8.4 5.4 90, car_wreck 9.6 7.4 40, streetlight 1 10.4 90, streetlight 9.2 10.4 270, bus_wreck 10 17 350'
      ),
      pool: T('soldat 1, jeep 1, commando 2, apc 4, tank 4, uav 6, blinde 6, jammer 9, repair 9, heli 10, heavy 12')
    }),
    // colimaçon carré jusqu'à la dernière barricade
    map('Dernier quartier', 'incendie', 20, 1020, 137, {
      boss: 'boss_train',
      radius: 0.8,
      paths: ['-7 0.8, 9.4 0.8, 9.4 16.4, 1 16.4, 1 4, 6.4 4, 6.4 13, 3.7 13, 3.7 9.6'],
      hq: [3.7, 8.4],
      hqrot: 0,
      set: T(
        'ruin2 7.9 7 90, bus_wreck 3.6 2.4 95 3.8 -0.8, car_wreck 7.8 11 65 7.9 11, ruin2 5 14.8 0, hedgehog1 2.4 11 0, hedgehog1 4.9 6.4 40, ruin1 12 6 270, rubble1 2.4 5.8 0, car_wreck 7.8 2.4 40 7.9 2.7, billboard1 -1 10 90'
      ),
      pool: T('soldat 1, eclaireur 1, jeep 1, blinde 2, truck 2, drone 3, apc 3, medic 4, tank 4, commando 6, uav 8, heli 10, heavy 11, jammer 12')
    })
  ],
  // ================================================================= CERISIERS
  cerisiers: [
    // sentier sacré : descente, remontée sous les torii, descente
    map('Le sentier des torii', 'rose', 18, 860, 397, {
      curvy: true,
      paths: ['1.4 -7, 1.4 -1, 1 4, 1.4 9, 2 13, 3.6 14.6, 5 13, 5 9, 5 5, 5.4 2.4, 7.2 1.2, 8.8 3, 9 8, 8.4 12.6, 7.8 16.6'],
      hq: [7.8, 17.6],
      set: T(
        'torii1 5 11.6 0, torii1 5 9.6 0 5.1 10.1, torii1 5 7.6 0 5 7.9, torii1 5 5.6 0 5 6, lantern1 3.8 10.6 0, lantern1 6.2 8.6 0, lantern1 3.8 6.6 0, minka1 3.4 0.8 160, minka1 0.8 17 60 0.4 17.3, lantern1 6.2 4.6 0'
      ),
      pool: T('soldat 1, eclaireur 1, commando 2, jeep 2, drone 3, truck 3, blinde 4, medic 6, uav 6, apc 7, tank 8, heli 10, repair 11, heavy 12')
    }),
    // rizières en terrasses : la digue zigzague entre les bassins
    map('Les rizières du Dragon', 'azur', 18, 960, 401, {
      radius: 0.9,
      blk: 0.04,
      paths: ['1 -7, 1 0.4, 9 2.4, 9 6.2, 1 4.2, 1 8, 9 10, 9 13.8, 3 12.3, 3 16.6'],
      hq: [3, 17.6],
      relief: [
        hill(3.6, 2.9, 2.6, 1.2, 0.85, { rot: 14, sq: 8 }),
        hill(6.6, 7.6, 2.6, 1.2, 0.6, { rot: 14, sq: 8 }),
        hill(4.6, 10.9, 2.6, 1.2, 0.35, { rot: 14, sq: 8 })
      ],
      fields: [
        ...crop(
          'riziere 7.2 4 2.4 1.4 14, riziere 2.8 6.7 2.4 1.4 14, riziere 7.6 11.7 1.8 1.2 14, riziere 8.6 16.8 2.8 2.6 14, riziere 5 -1.4 5 2.4 14',
          true
        )
      ],
      set: T('minka1 9.6 0.2 200, minka1 5.6 15.3 74 5.4 16.2, lantern1 4.2 16.8 0, pagoda1 -1.8 6.4 90, tractor1 6.4 0.2 104, torii1 1 -1.2 0'),
      pool: T('soldat 1, eclaireur 1, jeep 2, blinde 3, drone 3, commando 4, apc 6, tank 8, medic 8, uav 9, heli 11, repair 11')
    }),
    // yin et yang : deux étangs, deux îlots, la route passe entre
    map('Le jardin des carpes', 'jour', 19, 1000, 409, {
      blk: 0.05,
      curvy: true,
      paths: ['8.6 -7, 8.6 -1, 6.4 0.8, 3 1, 1 3.4, 1.4 6.6, 4 8.6, 7.2 9.6, 9 12, 8.6 15, 6.6 16.8, 4.4 17.4'],
      hq: [3.4, 17.4],
      hqrot: 90,
      water: [
        poly('4.6 3.2, 7 2.8, 9 3.5, 9.6 5.2, 8.4 6.8, 6 6.6, 4 6, 3.4 4.6', { isles: [isle(6.5, 4.8, 1.2, 0.95)] }),
        poly('1.2 10.6, 3.6 11, 6 11.8, 6.6 13.2, 5.4 14.6, 2.8 14.9, 0.9 14.1, 0.3 12.2', { isles: [isle(3.4, 13, 1.2, 0.95)] })
      ],
      set: T(
        'pagoda1 9.8 8.6 180 9.8 8.5, lantern1 2.2 9.2 0, lantern1 7.4 8.2 0, minka1 0.8 0 120, torii1 8.6 -0.6 0 8.7 -1.3, lantern1 10.2 11 0, minka1 10.2 17.6 270 10.2 18.4, lantern1 0 8 0'
      ),
      pool: T('soldat 1, eclaireur 1, commando 2, jeep 2, blinde 4, medic 4, uav 6, apc 6, tank 8, jammer 10, heli 10, heavy 12')
    }),
    // éventail : trois arcs concentriques descendent les gradins
    map('La pagode aux mille marches', 'dore', 19, 1020, 419, {
      curvy: true,
      blk: 0.05,
      paths: ['-7 0.6, -1 0.6, @0.6 9 8.8 8.4 -90 90, -0.6 16.2, @0.6 9 6 5.7 90 -90, -0.4 4.6, @0.6 9 3.3 2.9 -90 0, 2.4 9.2'],
      hq: [1, 9.2],
      hqrot: 90,
      fields: crop('fleurs 6.8 9 1.2 5 0, fleurs 9.6 2.6 1.6 1.6 0'),
      set: T(
        'pagoda1 9.6 0.8 220, minka1 9.6 17.2 5 9.8 17.2, lantern1 7 4.8 0, lantern1 7 13.2 0, torii1 9.4 9 0 9.3 10.3, torii1 6.6 10.4 -14 6.2 9.5, lantern1 4.6 11 0, lantern1 4.6 7 0, minka1 -2.2 12.6 90'
      ),
      pool: T('soldat 1, eclaireur 1, jeep 1, truck 2, commando 3, blinde 3, drone 3, apc 4, tank 6, medic 6, uav 8, heli 10, repair 10, heavy 11')
    }),
    // lacets en travers du torrent, un petit pont à chaque passage
    map('Le col des pétales', 'rose', 21, 1060, 421, {
      boss: 'boss_launcher',
      curvy: true,
      paths: [
        '17 -0.6, 11 0, 8.4 0.8, 5 1.4, 2 2, 1 3.8, 2.6 5.2, 5.4 5, 8.2 5, 9.2 6.8, 7.6 8.4, 4.6 8.6, 1.8 9, 1 10.8, 2.6 12.4, 5.4 12.2, 8 12.4, 9 14.2, 7.6 15.8, 5 16.4, 3.4 16.6'
      ],
      hq: [2.4, 16.8],
      hqrot: 90,
      water: [river(1.1, '4 -16, 4.4 -4, 4.6 0, 5.2 3, 4.6 6.6, 5.2 10, 4.8 13.6, 5.6 18, 5 24, 6 36')],
      blk: 0.04,
      relief: [
        hill(9.4, 2.9, 3.4, 1.1, 0.8, { sq: 5, e: 0.35 }),
        hill(0.6, 6.9, 3.4, 1.1, 0.6, { sq: 5, e: 0.35 }),
        hill(9.4, 10.3, 3.4, 1.1, 0.4, { sq: 5, e: 0.35 })
      ],
      set: T(
        'torii1 8.4 0.9 100, torii1 8 12.4 90 5.8 12.2, pagoda1 11.6 3.4 240, minka1 -1.8 6.8 90, minka1 9.8 17.6 180 9.8 18.2, lantern1 0.2 14 0, minka1 1 0 140, lantern1 6.4 14.2 0'
      ),
      pool: T('soldat 1, jeep 1, eclaireur 1, commando 2, blinde 2, apc 3, tank 4, uav 6, medic 6, repair 9, heli 10, heavy 10, jammer 11')
    })
  ],
  // ================================================================= JUNGLE
  jungle: [
    // le fleuve éclate en trois bras, cinq ponts pour les franchir
    map('Le delta', 'matin', 19, 1000, 139, {
      curvy: true,
      blk: 0.05,
      paths: ['-7 7, -1 6.8, 1.4 5.8, 2.2 3.4, 3.4 1.6, 6 1.2, 8.6 2.4, 9.6 5, 9.6 8.4, 8.2 10.8, 5.4 11.8, 3.6 12.8, 3 14.8, 3 16.6'],
      hq: [3, 17.6],
      water: [
        river(1.4, '9 -18, 6.4 -6, 5.4 -1.6, 5 2, 5 5, 5.4 9, 5.2 13, 5.8 18, 7 34'),
        river(0.9, '5 7, 3.6 9, 2 11.6, 0.4 14.4, -1.4 18, -4 34'),
        river(0.9, '5 7, 6.6 8.8, 7.8 11.2, 9 14, 10.8 17, 14 34')
      ],
      set: T(
        'hut1 0.8 1.4 30, hut1 10 0.2 240, boat1 5.4 15.4 10, boat1 5 3.4 0, hut1 7.4 17 210 7.1 16.9, hut1 -1.6 9.4 260, pier1 6.2 5.4 90, hut1 11.8 7 270'
      ),
      pool: T('soldat 1, eclaireur 1, commando 2, jeep 2, drone 3, blinde 4, medic 4, apc 6, tank 8, uav 9, heli 11')
    }),
    // la route passe sous la pyramide
    map('Le temple perdu', 'azur', 19, 1040, 149, {
      radius: 1.3,
      blk: 0.1,
      paths: ['1.2 -7, 1.2 6.6, 8.8 6.6, 8.8 14.6, 4.6 14.6'],
      hq: [3.4, 14.6],
      hqrot: 90,
      relief: [hill(5, 6.6, 2.5, 3.2, 0.95, { sq: 9, e: 0.35 })],
      tunnels: [bore('2.9 6.6, 7.1 6.6', 1)],
      set: T('temple1 5 5.4 0, ruin2 5 1 30, ruin2 5.6 11.2 200, temple1 0.8 10.6 90, ruin2 8.8 1.6 100, hut1 0.8 17.6 30, log1 9.8 17.4 0'),
      pool: T('soldat 1, commando 1, eclaireur 2, jeep 2, blinde 3, medic 4, uav 6, apc 6, tank 6, jammer 10, repair 11, heavy 12')
    }),
    // deux pistes serpentent entre six mares
    map('Le marécage', 'brume', 20, 1080, 151, {
      curvy: true,
      blk: 0.05,
      paths: [
        '-7 1, -1 1, 2 1.4, 3.8 3.4, 3 5.8, 1 7.8, 1 10.4, 3 12, 4.8 13.8, 5 16.6',
        '17 2.4, 11 2.4, 8.4 3.2, 7 5.4, 8.4 7.6, 9 10, 7.4 12, 5.4 13.6, 5 16.6'
      ],
      hq: [5, 17.6],
      water: [
        pond(5.9, 1.4, 1.2, 1.1, 1),
        pond(0.7, 4.8, 1.2, 1.2, 2),
        pond(4.9, 9, 1.6, 2, 3),
        pond(10.2, 6.2, 0.9, 1.3, 4),
        pond(1.2, 14.9, 1.6, 1.5, 5),
        pond(8.8, 15.2, 1.6, 1.7, 6)
      ],
      set: T('hut1 5.2 5.4 0 5.2 5.5, hut1 9.8 0 200, boat1 4.9 9.2 40, boat1 1.4 14.8 100, hut1 -1.4 12 90, watchtower1 10 12.6 0 10.1 13'),
      pool: T('soldat 1, eclaireur 1, commando 1, jeep 2, truck 2, drone 3, medic 4, apc 4, tank 6, repair 8, heli 10, jammer 10, heavy 11')
    }),
    // la piste se noue deux fois sur elle-même
    map('Sous la canopée', 'pluie', 20, 1100, 157, {
      curvy: true,
      paths: [
        '5.2 -7, 5.2 -1, 5.3 3, 4.8 6, 2.8 7, 0.9 5.4, 1.2 3, 3.2 2, 6 2.4, 8.6 3.6, 8.6 6.2, 6.2 7.4, 5 9.6, 5.4 12.2, 7.4 13.4, 9.2 12, 8.6 10, 6.2 9.5, 3.4 10.2, 1.4 12, 1.8 14.6, 3.6 16.6'
      ],
      hq: [4.2, 17.6],
      set: T(
        'temple1 9 16.4 190 10.2 16.4, hut1 9.8 0.8 260 9.8 0.7, log1 2.9 4.5 30, ruin2 7.2 11.5 0, ruin2 0.8 0 20, hut1 0.6 17.6 30 0.4 17.8, log1 7 5 60'
      ),
      pool: T('soldat 1, commando 1, jeep 1, blinde 2, drone 3, apc 3, medic 4, tank 4, uav 6, heli 10, heavy 11, jammer 11')
    }),
    // l'ennemi jaillit de deux galeries au pied du massif
    map('Le nid du Spectre', 'nuit', 22, 1140, 163, {
      boss: 'boss_wing',
      curvy: true,
      paths: [
        '1.8 -7, 1.8 3.4, 1.6 6, 2.8 8.4, 5.6 9.4, 8.4 10.6, 9 13, 7.4 15, 5 15.6, 4 16.6',
        '6.4 -7, 6.4 3.4, 6.8 5.4, 9 7, 9.4 9, 9.2 11.2, 9 13, 7.4 15, 5 15.6, 4 16.6'
      ],
      hq: [3.4, 17.6],
      relief: [hill(5, -0.6, 13, 4.2, 1.2, { sq: 6 })],
      tunnels: [bore('1.8 -7, 1.8 3.5', 1.2), bore('6.4 -7, 6.4 3.5', 1.2)],
      set: T(
        'hangar1 5.6 12.6 200 11.8 12.2, container1 4.2 1.4 80, bunker_old 0.8 12.6 90, watchtower1 4.2 6 90 4.2 2.6, tank_wreck 9.6 17.4 40, temple1 9.6 1 0'
      ),
      pool: T('soldat 1, commando 1, jeep 1, blinde 2, drone 3, apc 3, tank 4, medic 4, uav 6, repair 8, heli 10, heavy 10, jammer 11')
    })
  ],
  // ================================================================= VOLCAN
  volcan: [
    // deux langues de lave forcent la route à zigzaguer
    map('Champ de lave', 'cendres', 20, 1060, 167, {
      curvy: true,
      blk: 0.08,
      paths: ['-7 1.6, -1 1.6, 3 1.8, 6.6 1.8, 9 3.4, 9 6, 6.6 7.6, 3 7.8, 1 9.6, 1.2 12, 3.4 13.4, 6.6 13.4, 8.4 14.8, 8.4 16.6'],
      hq: [8.4, 17.6],
      water: [river(1.3, '-20 6, -8 4.4, 0 4.9, 3 4.6, 6.2 4.8'), river(1.3, '32 9, 18 11.4, 10 10.4, 7 10.8, 4 10.6'), pond(2, 17, 2, 1, 2)],
      set: T('tank_wreck 9.8 0 40, pipes1 5 16 0, tank_wreck 0.6 14.8 90 0.4 14.8, container1 6.4 15.4 20, hedgehog1 10.2 12.6 0, crane1 12 7.6 90'),
      pool: T('soldat 1, jeep 1, eclaireur 1, blinde 2, truck 2, apc 3, drone 3, tank 4, commando 4, repair 9, heli 10, heavy 10, jammer 12')
    }),
    // deux serpentins emboîtés au milieu des cuves
    map('La raffinerie', 'nuit', 20, 1100, 173, {
      radius: 0.8,
      blk: 0.05,
      paths: ['-7 1.4, 8 1.4, 8 4.6, 1 4.6, 1 13, 5 13, 5 16.6', '17 7.6, 3.6 7.6, 3.6 10.3, 9 10.3, 9 13, 5 13, 5 16.6'],
      hq: [5, 17.6],
      set: T(
        'oiltank1 2.6 3 0, oiltank1 4.8 3 0, pipes1 9.8 3 90, container1 6.3 8.95 90, oiltank1 9.6 5.6 0, crane1 2.6 15.6 0, container2 7.6 15.6 0, oiltank1 0.8 16.4 315 -0.7 16.5, pipes1 7 11.7 0, container1 9.6 16.4 100'
      ),
      pool: T('soldat 1, eclaireur 1, jeep 1, apc 2, truck 2, tank 3, blinde 3, medic 4, uav 6, commando 6, jammer 8, repair 8, heli 10, heavy 10')
    }),
    // maelström dans le cratère : tout tourne autour du lac de lave
    map('La caldeira', 'cendres', 21, 1140, 179, {
      curvy: true,
      blk: 0.04,
      paths: [
        '-7 3.4, -1 3.8, 0.8 4.4, @5 7.6 3.4 4.8 215 475, 2 13.6, 3 15.2, 5 16.6',
        '17 6.4, 11 6.4, @5 7.6 3.4 4.8 -8 115, 2 13.6, 3 15.2, 5 16.6'
      ],
      hq: [5, 17.6],
      water: [lake(5, 7.6, 1.15, 2.3)],
      relief: [hill(5, 7.8, 9.5, 12.5, 1.1, { hole: [5.9, 7], sq: 5 })],
      set: T(
        'tank_wreck 6.8 13.6 20, hedgehog1 0.2 9 0, container2 9 0.4 10 8.5 0.3, bunker_old 9.2 16.6 180 9.2 16.5, crane1 12.4 11 90, lava_rock1 0.6 0.4 0'
      ),
      pool: T('soldat 1, jeep 1, eclaireur 1, commando 2, drone 3, apc 3, tank 3, blinde 3, medic 4, uav 6, repair 9, heavy 9, heli 10, jammer 10')
    }),
    // trois routes, une seule porte dans la muraille
    map('Porte de l’enfer', 'incendie', 22, 1200, 181, {
      curvy: true,
      blk: 0.05,
      paths: [
        '-7 5, -1 5, 1.6 4.4, 3.4 6, 5 8, 5 10.4, 6.6 12, 8.6 13.4, 7.8 15.6, 5.6 16, 4.4 17',
        '5 -7, 5 -1, 5 3, 5 8, 5 10.4, 6.6 12, 8.6 13.4, 7.8 15.6, 5.6 16, 4.4 17',
        '17 2, 11 2, 8.6 2.6, 7 5, 5 8, 5 10.4, 6.6 12, 8.6 13.4, 7.8 15.6, 5.6 16, 4.4 17'
      ],
      hq: [3.4, 17.2],
      hqrot: 90,
      water: [river(1, '-20 14, -6 12.6, 0 12.4, 2.6 13, 4.4 14.2')],
      relief: [hill(-1.6, 9.4, 5.4, 1.5, 1.35, { sq: 7 }), hill(11.6, 9.4, 5.4, 1.5, 1.35, { sq: 7 })],
      set: T(
        'hangar1 1.6 0.8 130 1.4 -1.2, bunker_old 2.7 9.5 180, bunker_old 7.3 9.5 270 7.5 9.5, watchtower1 9.4 5.6 0, tank_wreck 3 3.4 60 2.6 3.3, hedgehog1 3.3 11.3 0, hedgehog1 8.7 7.4 30, hedgehog1 1.6 7.2 0, hedgehog1 7.9 11.3 0, tank_wreck 9.8 16.6 70'
      ),
      pool: T('soldat 1, jeep 1, eclaireur 1, blinde 1, apc 2, drone 3, tank 3, commando 3, medic 4, uav 6, repair 8, heavy 9, heli 10, jammer 10')
    }),
    // la dernière forteresse : une île cernée de lave au centre de la carte
    map('Opération Oméga', 'nuit', 25, 1500, 191, {
      boss: 'omega',
      curvy: true,
      blk: 0.05,
      paths: [
        '1 -7, 1 -1, 0.9 4, 0.9 9, 1.4 13.4, 5 16.4, 8.6 13.4, 9.1 9, 8.8 4.8, 7 2.2, 5.2 2.6, 5 4.6, 5 7.4',
        '17 17.4, 11 17, 9.4 15.4, 9 12, 9.1 9, 8.8 4.8, 7 2.2, 5.2 2.6, 5 4.6, 5 7.4'
      ],
      hq: [5, 8.8],
      hqrot: 0,
      water: [lake(5, 9, 2.9, 3.4, { isles: [isle(5, 9, 1.9, 2.3)] })],
      set: T(
        'bunker_old 3 0.4 180, bunker_old 9.4 0.6 190 9.5 0.4, hangar1 1.6 17.4 90 1.7 17.5, hedgehog1 3 3 0, hedgehog1 7 4.2 40, watchtower1 6.4 0.2 340 6.2 0.1, tank_wreck 6.8 17.6 110 6.6 17.7, container1 4.4 17.8 70, oiltank1 11 3 330 11.3 3, oiltank1 11 5 30 11.1 5, container2 -1.4 6 90, tank_wreck 3 13.2 130 3.2 13, pipes1 11.2 8.6 0'
      ),
      pool: T(
        'soldat 1, jeep 1, eclaireur 1, blinde 1, apc 2, commando 2, truck 2, tank 3, medic 4, drone 5, repair 6, uav 7, heavy 9, jammer 9, heli 11'
      )
    })
  ]
};
// Résistance des ennemis par carte : 45 % (début) à 70 % (fin) de ce que tient le joueur automatique (tools/balance.mjs)
const F = [
  1.46, 1.42, 1.22, 0.95, 1.38, 0.81, 0.95, 1.15, 1.79, 1.73, 2.16, 3.4, 0.75, 1.06, 1.4, 2.17, 1.12, 2.62, 1.19, 1.2, 2.5, 1.52, 1.26, 1.66, 2.7,
  3.09, 2.37, 2.15, 2.91, 3.37, 1.88, 1.91, 1.49, 1.18, 1.74, 2.37, 2.82, 2.42, 1.35, 1.19, 1.41, 1.88, 2.02, 3.4, 2.87, 2.81, 1.06, 1.69, 2.28, 1.8
];
// Résistance des aéronefs par carte, en plus de ce que donne la longueur de leur route (survol, sim/map.js). Réglée au joueur automatique : selon le tracé,
// ils passent plus ou moins longtemps sous le feu ; ici ils menacent partout sans jamais décider seuls de la partie
const VOL = [
  1, 1, 1, 1, 1.68, 0.93, 1.41, 0.94, 1.18, 1.09, 0.9, 1.42, 1.08, 0.97, 0.83, 1.8, 1.42, 1.56, 1.57, 1.31, 0.77, 1, 1.28, 0.78, 0.8, 0.75, 0.75,
  0.83, 1.08, 0.66, 1.49, 0.72, 1.32, 1.5, 0.81, 0.86, 0.77, 0.75, 1.2, 1.09, 1.6, 0.82, 1.08, 0.95, 0.85, 0.7, 1.28, 1.62, 1.65, 0.98
];
export const LEVELS = THEME_ORDER.flatMap(theme => CAMPAIGN[theme].map(l => ({ theme, ...l })));
LEVELS.forEach((l, i) => {
  l.id = i + 1;
  l.f = F[i] || 1;
  l.a = VOL[i] || 1;
});
// Tours et pièges débloqués en atteignant une carte (pouvoirs : champ unlock dans data/tech.js)
export const UNLOCKS = {
  mg: 1,
  cannon: 1,
  minigun: 2,
  mine: 3,
  sniper: 4,
  wire: 4,
  flame: 5,
  mortar: 6,
  missile: 9,
  javelin: 11,
  emp: 13,
  gatling: 16,
  radar: 19,
  drone: 23,
  laser: 27,
  mlrs: 33,
  rail: 39
};
/** identifiant actuel d'une carte de la v1 (30 cartes, 6 théâtres) : sert à reprendre les anciennes sauvegardes */
export const fromV1 = id => (id <= 5 ? id : id <= 10 ? id + 5 : id <= 15 ? id + 10 : id <= 20 ? id + 15 : id + 20);
export const DIFFS = [
  { id: 'normal', name: 'Normal', hp: 1, gold: 1, desc: 'L’expérience prévue.' },
  { id: 'veteran', name: 'Vétéran', hp: 1.35, gold: 1, speed: 1.05, desc: 'Ennemis +35 % de résistance, un peu plus rapides.' },
  { id: 'elite', name: 'Élite', hp: 1.55, gold: 1, speed: 1.08, desc: 'Ennemis +55 % de résistance, plus rapides.' }
];
