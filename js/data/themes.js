// Ambiances visuelles : sols, végétation, lumière, météo. Les noms de modèles renvoient à assets/models.
// Fiche d'un thème :
//  amb, dust       son d'ambiance, couleur de la poussière et de la terre projetée
//  ground          a, b : les deux sols mêlés ; road, slope : route et parois ; u* : répétition ; tint* : teintes ; bAmt : part du sol b
//                  macro : [plages à l'ombre, plages au soleil] ; patch : [r, g, b, force] plages d'accent ; verge : [r, g, b, force] bas-côté
//                  under : sous les arbres ; bank : bord de l'eau ; crest : arête des plateaux ; us : [largeur, hauteur] de la matière des parois
//  water           kind : water, sea (lagon), swamp, ice, lava ; shallow, mid, deep : couleurs du bord au large
//  trees, small    [modèle, poids] ; tall : part des arbres parmi les obstacles ; open : part des clairières autour de la carte
//  cover           couvert au sol sans effet sur le jeu (voir Scenery.cover) ; hedge : haie des champs
//  lush            [r, g, b, largeur] : prairie au bord de l'eau (oasis) ; cracks : filets de lave dans la croûte
//  cliffTint, hue  teinte des grands rochers ; teintes par modèle ([r, g, b] tirés au hasard)
//  dunes           force des grandes ondulations du sol (sable, congères)
//  leaf            teinte par modèle, en plus de l'éclat propre à chacun (scenery.js) ; leafK : éclat général du feuillage
//  far, road       grands reliefs lointains ; objet posé le long des routes hors de la carte
//  life            particules et oiseaux (voir render/weather.js)
const TUFT = (n, col, o) => ({ t: 'grass1', n, col, ...o }),
  DRY = (n, col, o) => ({ t: 'grass_dry', n, col, ...o }),
  POSY = (t, n, o) => ({ t, n, s: [0.75, 1.15], k: [3, 9], r: 0.42, at: 'wild', ...o });

export const SKIN = {
  // sous-bois lumineux : prairie vive, chênes et sapins, coquelicots et fleurs bleues au bord des chemins
  foret: {
    amb: 'wind_loop',
    dust: [0.4, 0.34, 0.26],
    ground: {
      a: 'meadow',
      b: 'grass',
      road: 'dirt',
      slope: 'rock',
      ua: 0.24,
      ub: 0.3,
      ur: 0.3,
      tintA: [1.12, 0.78, 1.0],
      tintB: [1.45, 1.42, 1.1],
      tintR: [1.42, 1.3, 1.12],
      tintS: [1.05, 1.02, 0.94],
      bAmt: 0.46,
      macro: [
        [0.72, 0.86, 0.74],
        [1.2, 1.12, 0.86]
      ],
      verge: [1.18, 1.0, 0.62, 0.7],
      under: [0.86, 0.74, 0.5],
      bank: [0.62, 0.58, 0.46]
    },
    hill: 2.6,
    water: { kind: 'water', deep: 0x1c6f86, shallow: 0x5fb8a8 },
    trees: [
      ['pine1', 2.4],
      ['pine2', 2.4],
      ['oak1', 3.4],
      ['birch1', 2]
    ],
    small: [
      ['bush1', 3],
      ['bush_flower', 0.8],
      ['rock1', 1.2],
      ['rock2', 1],
      ['stump1', 0.7],
      ['log1', 0.5],
      ['fern1', 1.2]
    ],
    big: ['rock_big'],
    cliff: 'cliff1',
    cliffTint: [1.25, 1.4, 1.4],
    leaf: { oak1: [1.02, 1, 0.84], birch1: [1.15, 1.05, 0.7], pine1: [0.94, 1, 0.95], pine2: [0.9, 1, 1], bush1: [1, 1, 0.85] },
    cover: [
      TUFT(1500, [0x6f9a34, 0xa7b84a]),
      TUFT(700, [0x8aa53c, 0xc2c25a], { at: 'road', s: [0.9, 1.6] }),
      POSY('flowers1', 460, { min: 0.55 }),
      POSY('flowers2', 420, { min: 0.55 }),
      POSY('flowers1', 90, { at: 'road', k: [2, 5] }),
      POSY('flowers2', 90, { at: 'road', k: [2, 5] }),
      { t: 'fern1', n: 90, at: 'tree', s: [0.6, 1], k: [1, 3] },
      { t: 'bush1', n: 70, s: [0.35, 0.6], k: [1, 4], r: 0.3 },
      { t: 'rock1', n: 70, at: 'road', s: [0.2, 0.42], k: [1, 3] },
      { t: 'rock1', n: 60, at: 'foot', s: [0.25, 0.6], k: [1, 3] },
      { t: 'reed1', n: 160, at: 'shore', s: [0.6, 1], k: [2, 6] }
    ],
    hedge: 'bush1',
    road: { t: 'fence1', step: 1.15, d: 1, rot: 90 },
    enemy: 0x87946f,
    density: 1.15,
    pad: 'dirt',
    litter: ['barrels1', 'crates1', 'barrier1'],
    life: ['birds', 'pollen', 'rays']
  },
  // sable blanc, lagon turquoise, cocotiers et bougainvilliers
  cote: {
    amb: 'sea_loop',
    dust: [0.82, 0.72, 0.54],
    ground: {
      a: 'beach',
      b: 'meadow',
      road: 'gravel',
      slope: 'sandrock',
      ua: 0.24,
      ub: 0.26,
      ur: 0.3,
      tintA: [0.98, 1.06, 1.18],
      tintB: [0.98, 0.72, 0.9],
      tintR: [0.86, 0.7, 0.52],
      tintS: [1.25, 1.12, 0.98],
      bAmt: 0.42,
      macro: [
        [0.88, 0.92, 0.94],
        [1.1, 1.08, 1.04]
      ],
      verge: [0.94, 0.96, 0.8, 0.5],
      under: [0.86, 0.92, 0.7],
      bank: [0.78, 0.72, 0.62],
      crest: [1.12, 1.16, 0.96]
    },
    hill: 1.6,
    water: { kind: 'sea', shallow: 0x86ecd8, mid: 0x18b3bd, deep: 0x0b5f98 },
    trees: [
      ['coco1', 5],
      ['palm1', 1.6]
    ],
    small: [
      ['bush_flower', 2.4],
      ['pampas1', 2],
      ['agave1', 1.6],
      ['bush1', 1.4],
      ['rock_sea1', 0.8]
    ],
    big: ['rock_big'],
    cliff: null,
    rockTint: 0xe6d8c0,
    leaf: { coco1: [0.95, 0.9, 0.9] },
    cover: [
      TUFT(700, [0x86b34a, 0xc4cc6a], { at: 'wild', min: 0.5 }),
      DRY(320, [0xc9bf7a, 0xe2d79a], { at: 'road' }),
      { t: 'pampas1', n: 110, s: [0.45, 0.8], k: [1, 4], at: 'wild', min: 0.52 },
      { t: 'bush_flower', n: 80, s: [0.35, 0.65], k: [1, 3], at: 'wild', min: 0.5 },
      POSY('flowers2', 160, { min: 0.55 }),
      { t: 'agave1', n: 70, s: [0.6, 1], k: [1, 3] },
      { t: 'rock_sea1', n: 40, at: 'shore', s: [0.25, 0.7], k: [1, 3] },
      { t: 'rock_sea1', n: 26, at: 'water', s: [0.5, 1.1], k: [1, 3], r: 0.7, wd: 0.5, y: -0.05 },
      { t: 'rock1', n: 50, at: 'foot', s: [0.25, 0.6], k: [1, 3] }
    ],
    road: { t: 'coco1', step: 2.1, d: 1.5 },
    enemy: 0xb9a77c,
    density: 0.62,
    open: 0.44,
    pad: 'gravel',
    litter: ['barrels1', 'crates1', 'barrier1'],
    life: ['gulls', 'spray']
  },
  // dunes dorées, palmeraies et points d'eau
  desert: {
    amb: 'wind_loop',
    dust: [0.7, 0.57, 0.4],
    ground: {
      a: 'beach',
      b: 'sandrock',
      road: 'gravel',
      slope: 'strata',
      ua: 0.2,
      ub: 0.22,
      ur: 0.3,
      tintA: [0.9, 0.84, 0.72],
      tintB: [1.2, 0.98, 0.72],
      tintR: [0.76, 0.62, 0.46],
      tintS: [1.5, 1.5, 1.2],
      bAmt: 0.38,
      macro: [
        [0.86, 0.8, 0.76],
        [1.12, 1.08, 0.96]
      ],
      verge: [0.86, 0.8, 0.7, 0.6],
      under: [0.84, 0.92, 0.6],
      bank: [0.62, 0.78, 0.42],
      lush: [0.62, 1.12, 0.22, 1.0],
      crest: [1.38, 1.28, 1.06],
      us: [0.3, 0.7]
    },
    hill: 2.2,
    dunes: 1,
    water: { kind: 'sea', shallow: 0x7fe0c0, mid: 0x1fa79a, deep: 0x0f6f86, foam: 0.15 },
    trees: [
      ['palm1', 3.4],
      ['acacia1', 1.6],
      ['cactus1', 2.4]
    ],
    small: [
      ['bush_dry', 2],
      ['agave1', 1.6],
      ['rock1', 2],
      ['rock2', 2],
      ['rock3', 1.2]
    ],
    big: ['rock_big'],
    cliff: 'cliff1',
    rockTint: 0xd09a60,
    leaf: { palm1: [0.95, 1.08, 0.7], acacia1: [1, 1.05, 0.8] },
    cover: [
      DRY(620, [0xb7a452, 0xdcc277]),
      DRY(260, [0xb7a452, 0xdcc277], { at: 'road' }),
      TUFT(420, [0x7fa33c, 0xb4bf55], { at: 'shore', s: [0.9, 1.6] }),
      { t: 'reed1', n: 260, at: 'shore', s: [0.6, 1.05], k: [2, 7] },
      { t: 'bush_flower', n: 26, at: 'shore', s: [0.4, 0.7], k: [1, 3] },
      { t: 'palm1', n: 22, at: 'shore', s: [0.5, 0.85], k: [1, 3], r: 0.5, block: true, shadow: true },
      { t: 'pampas1', n: 46, s: [0.4, 0.7], k: [1, 3], at: 'wild', min: 0.54 },
      { t: 'bush_flower', n: 34, s: [0.3, 0.55], k: [1, 2], at: 'wild', min: 0.52 },
      { t: 'bush_dry', n: 60, s: [0.45, 0.8], k: [1, 3] },
      { t: 'agave1', n: 130, s: [0.6, 1.05], k: [1, 4] },
      { t: 'rock1', n: 120, s: [0.2, 0.5], k: [1, 4] },
      { t: 'rock3', n: 60, at: 'road', s: [0.2, 0.4], k: [1, 3] },
      { t: 'rock1', n: 190, at: 'foot', s: [0.25, 0.8], k: [2, 5] }
    ],
    road: { t: 'pylon1', step: 3.4, d: 1.5 },
    enemy: 0xc9ae7c,
    density: 0.58,
    pad: 'gravel',
    litter: ['barrels1', 'crates1', 'container1', 'barrier1'],
    life: ['dust', 'birds']
  },
  // érables rouges et or, tapis de feuilles, moissons
  automne: {
    amb: 'wind_loop',
    dust: [0.46, 0.35, 0.22],
    ground: {
      a: 'meadow',
      b: 'autumn',
      road: 'dirt',
      slope: 'rock',
      ua: 0.24,
      ub: 0.26,
      ur: 0.3,
      tintA: [1.5, 0.66, 0.8],
      tintB: [1.12, 1.0, 0.8],
      tintR: [1.5, 1.3, 1.08],
      tintS: [1.12, 1.0, 0.86],
      bAmt: 0.5,
      macro: [
        [0.84, 0.86, 0.72],
        [1.18, 1.08, 0.86]
      ],
      verge: [1.2, 0.98, 0.56, 0.7],
      under: [1.06, 0.72, 0.42],
      bank: [0.62, 0.54, 0.42]
    },
    hill: 2.6,
    water: { kind: 'water', deep: 0x1d6b8c, shallow: 0x62b3ae },
    trees: [
      ['maple_red', 3],
      ['maple_gold', 2.6],
      ['birch_gold', 2.2],
      ['pine1', 1.1]
    ],
    small: [
      ['bush1', 1.6],
      ['fern1', 1],
      ['rock1', 1.2],
      ['rock2', 1],
      ['stump1', 0.8],
      ['log1', 0.8],
      ['haybale1', 0.4]
    ],
    big: ['rock_big'],
    cliff: 'cliff1',
    cliffTint: [1.2, 1.3, 1.2],
    leaf: { bush1: [1.7, 0.84, 0.5], fern1: [1.7, 0.8, 0.5], birch_gold: [1.02, 1.1, 0.8] },
    cover: [
      TUFT(1100, [0xb08a34, 0xd8b050]),
      TUFT(600, [0xc79a3a, 0xe6c060], { at: 'road', s: [0.9, 1.6] }),
      POSY('flowers1', 170, { min: 0.6 }),
      { t: 'pampas1', n: 90, s: [0.4, 0.7], k: [1, 4], at: 'wild', min: 0.54 },
      { t: 'fern1', n: 120, at: 'tree', s: [0.6, 1], k: [1, 3] },
      { t: 'bush1', n: 80, s: [0.35, 0.6], k: [1, 4], r: 0.3 },
      { t: 'rock1', n: 70, at: 'road', s: [0.2, 0.42], k: [1, 3] },
      { t: 'rock1', n: 60, at: 'foot', s: [0.25, 0.6], k: [1, 3] },
      { t: 'reed1', n: 160, at: 'shore', s: [0.6, 1], k: [2, 6] }
    ],
    hedge: 'bush1',
    road: { t: 'fence1', step: 1.15, d: 1, rot: 90 },
    enemy: 0x9a8f62,
    density: 0.86,
    pad: 'dirt',
    litter: ['barrels1', 'crates1', 'barrier1'],
    life: ['leaves', 'birds', 'rays']
  },
  // neige bleutée, glace et sapins givrés
  neige: {
    amb: 'wind_loop',
    dust: [0.8, 0.83, 0.88],
    ground: {
      a: 'snow',
      b: 'snow',
      road: 'mud',
      slope: 'rock',
      ua: 0.24,
      ub: 0.15,
      ur: 0.3,
      tintA: [0.9, 0.97, 1.06],
      tintB: [0.74, 0.88, 1.08],
      tintR: [1.0, 0.94, 0.94],
      tintS: [0.86, 0.96, 1.12],
      bAmt: 0.4,
      macro: [
        [0.78, 0.88, 1.02],
        [1.06, 1.05, 1.03]
      ],
      verge: [0.86, 0.9, 0.96, 0.6],
      under: [0.7, 0.8, 0.96],
      bank: [0.72, 0.86, 1.0],
      crest: [1.12, 1.14, 1.18]
    },
    hill: 3.2,
    exp: 0.9,
    snow: 0.55,
    dunes: 0.7,
    snowLeaf: { pine1: 0.34, dead1: 0.4 },
    water: { kind: 'ice', deep: 0x1f7fb0, shallow: 0x8fdcf2 },
    trees: [
      ['pine_snow', 7],
      ['pine1', 1.4],
      ['dead1', 0.5]
    ],
    small: [
      ['rock1', 2],
      ['rock2', 1.6],
      ['ice1', 2.4],
      ['stump1', 0.6],
      ['log1', 0.5]
    ],
    big: ['rock_big', 'ice1'],
    cliff: 'cliff1',
    cliffTint: [1.3, 1.65, 2.1],
    cover: [
      DRY(360, [0xb09a62, 0xd8c890]),
      DRY(200, [0xb09a62, 0xd8c890], { at: 'road' }),
      { t: 'ice1', n: 60, s: [0.2, 0.5], k: [1, 4], at: 'wild', min: 0.5 },
      { t: 'rock1', n: 90, s: [0.25, 0.55], k: [1, 3] },
      { t: 'rock1', n: 80, at: 'foot', s: [0.3, 0.8], k: [1, 4] },
      { t: 'pine_snow', n: 34, s: [0.16, 0.34], k: [1, 3], r: 0.45, at: 'wild', min: 0.52, shadow: true }
    ],
    road: { t: 'pylon1', step: 3.4, d: 1.5 },
    enemy: 0x6d7880,
    density: 1.1,
    pad: 'mud',
    litter: ['crates1', 'barrels1', 'barrier1'],
    life: ['birds']
  },
  // grès rouge en strates, mesas, végétation rare
  canyon: {
    amb: 'wind_loop',
    dust: [0.72, 0.4, 0.24],
    ground: {
      a: 'redsand',
      b: 'redrock',
      road: 'sand',
      slope: 'strata',
      ua: 0.24,
      ub: 0.2,
      ur: 0.3,
      tintA: [1.0, 0.98, 0.94],
      tintB: [1.04, 0.92, 0.86],
      tintR: [1.0, 0.86, 0.7],
      tintS: [1.12, 1.08, 1.02],
      bAmt: 0.42,
      macro: [
        [0.84, 0.74, 0.78],
        [1.12, 1.12, 1.0]
      ],
      verge: [0.84, 0.74, 0.68, 0.6],
      under: [0.84, 0.9, 0.6],
      bank: [0.66, 0.72, 0.42],
      lush: [0.72, 1.05, 0.26, 0.75],
      crest: [1.32, 1.22, 1.08],
      us: [0.3, 0.62]
    },
    hill: 3.4,
    water: { kind: 'sea', shallow: 0x7fd4b4, mid: 0x2a9c98, deep: 0x176f84, foam: 0.15 },
    trees: [
      ['joshua1', 3],
      ['cactus1', 2.4],
      ['acacia1', 0.5]
    ],
    small: [
      ['rock_red1', 3],
      ['agave1', 2],
      ['bush_dry', 1.4],
      ['rock_red2', 0.8]
    ],
    big: ['rock_red2'],
    cliff: null,
    far: ['mesa1', 'mesa2'],
    cover: [
      DRY(420, [0xc7a860, 0xe0c886]),
      DRY(180, [0xc7a860, 0xe0c886], { at: 'road' }),
      { t: 'agave1', n: 160, s: [0.6, 1.1], k: [1, 4] },
      { t: 'rock_red1', n: 90, s: [0.18, 0.42], k: [1, 4] },
      { t: 'rock_red1', n: 110, at: 'foot', s: [0.2, 0.6], k: [1, 4] },
      { t: 'bush_dry', n: 70, s: [0.45, 0.8], k: [1, 3] },
      { t: 'reed1', n: 160, at: 'shore', s: [0.6, 1], k: [2, 6] },
      TUFT(260, [0x8aa53c, 0xc2c25a], { at: 'shore', s: [0.9, 1.5] })
    ],
    road: { t: 'pylon1', step: 3.4, d: 1.5 },
    enemy: 0xb98a62,
    density: 0.5,
    pad: 'gravel',
    litter: ['barrels1', 'crates1', 'barrier1'],
    life: ['dust', 'birds']
  },
  // avenues modernes : façades colorées, enseignes, voitures, arbres de rue
  ville: {
    amb: 'city_loop',
    dust: [0.46, 0.44, 0.42],
    ground: {
      a: 'paving',
      b: 'grass',
      road: 'asphalt',
      slope: 'concrete',
      ua: 0.5,
      ub: 0.3,
      ur: 0.25,
      tintA: [1.3, 1.24, 1.2],
      tintB: [1.4, 1.4, 1.1],
      tintR: [0.78, 0.82, 0.96],
      bAmt: 0.4,
      lines: 1,
      macro: [
        [0.84, 0.88, 0.96],
        [1.08, 1.05, 1.0]
      ],
      verge: [1.16, 1.12, 1.06, 0.8],
      under: [0.8, 0.86, 0.62],
      bank: [0.7, 0.72, 0.74]
    },
    hill: 0.5,
    water: { kind: 'water', deep: 0x16506e, shallow: 0x3f8f98 },
    trees: [
      ['oak1', 2],
      ['birch1', 1.2],
      ['bush1', 1]
    ],
    small: [
      ['car_wreck', 1.6],
      ['barrier1', 1.2],
      ['streetlight', 1],
      ['rubble1', 1.4],
      ['bush1', 1.4],
      ['crates1', 0.6]
    ],
    blocks: [
      ['block1', 2.6],
      ['shop1', 2.4],
      ['village1', 1.6],
      ['village2', 1.2],
      ['ruin1', 1.2],
      ['ruin2', 0.8]
    ],
    paint: [
      [2.5, 1.35, 0.7],
      [2.4, 1.8, 0.85],
      [0.95, 1.6, 2.3],
      [2.3, 1.0, 0.8],
      [1.05, 1.9, 1.2],
      [2.1, 1.95, 1.65]
    ],
    hue: {
      car_wreck: [
        [6, 1.1, 0.8],
        [0.9, 2.2, 5.5],
        [6, 4.6, 0.9],
        [4.6, 4.6, 4.4],
        [1.2, 4, 3.4],
        [2, 1.9, 1.9]
      ]
    },
    big: ['ruin1', 'ruin2', 'block1', 'shop1'],
    cliff: null,
    city: true,
    tall: 0.34,
    leaf: { birch1: [1.15, 1.05, 0.7] },
    cover: [
      TUFT(500, [0x7da03c, 0xb4bf55], { at: 'wild', min: 0.52 }),
      TUFT(200, [0x7da03c, 0xb4bf55], { at: 'road' }),
      { t: 'bush1', n: 70, s: [0.4, 0.7], k: [1, 5], at: 'wild', min: 0.54 },
      { t: 'rubble1', n: 26, s: [0.25, 0.45], k: [1, 2] },
      POSY('flowers1', 70, { min: 0.58 })
    ],
    road: { t: 'streetlight', step: 2.6, d: 0.95, rot: 90 },
    enemy: 0x8e959e,
    density: 0.25,
    pad: 'paving',
    litter: ['barrels1', 'crates1', 'barrier1', 'rubble1'],
    life: ['birds']
  },
  // cerisiers en fleurs, bambous, rizières et dallages
  cerisiers: {
    amb: 'birds_loop',
    dust: [0.5, 0.42, 0.34],
    ground: {
      a: 'meadow',
      b: 'petals',
      road: 'stonepath',
      slope: 'rock',
      ua: 0.24,
      ub: 0.24,
      ur: 0.42,
      tintA: [1.0, 0.82, 1.1],
      tintB: [1.0, 0.92, 1.0],
      tintR: [1.1, 1.04, 0.98],
      tintS: [0.96, 1.0, 0.94],
      bAmt: 0.5,
      macro: [
        [0.78, 0.94, 0.86],
        [1.14, 1.08, 0.98]
      ],
      verge: [1.02, 1.02, 0.7, 0.6],
      under: [1.25, 0.86, 0.98],
      bank: [0.62, 0.62, 0.5]
    },
    hill: 2.6,
    water: { kind: 'water', deep: 0x1b6f7e, shallow: 0x69c0ac },
    trees: [
      ['cherry1', 4],
      ['cherry2', 2.2],
      ['bamboo1', 1.8],
      ['pine1', 0.7]
    ],
    small: [
      ['bush1', 2],
      ['bush_flower', 1.4],
      ['rock1', 1.2],
      ['rock2', 1],
      ['lantern1', 0.5],
      ['fern1', 1]
    ],
    big: ['rock_big'],
    cliff: 'cliff1',
    cliffTint: [1.25, 1.42, 1.5],
    leaf: { cherry1: [1.05, 0.95, 0.98], cherry2: [1.05, 1, 1] },
    cover: [
      TUFT(1000, [0x7faa3e, 0xb8c85c]),
      TUFT(450, [0x8fb046, 0xc6cf66], { at: 'road', s: [0.9, 1.5] }),
      POSY('flowers2', 420, { min: 0.53 }),
      POSY('flowers2', 120, { at: 'road', k: [2, 5] }),
      { t: 'bush_flower', n: 60, s: [0.35, 0.6], k: [1, 3], r: 0.3, at: 'wild', min: 0.52 },
      { t: 'bamboo1', n: 24, s: [0.3, 0.45], k: [2, 5], r: 0.5, at: 'wild', min: 0.6 },
      { t: 'rock1', n: 70, at: 'road', s: [0.2, 0.4], k: [1, 3] },
      { t: 'lotus1', n: 60, at: 'water', s: [0.6, 1], k: [1, 4], r: 0.7, wd: 0.3 },
      { t: 'reed1', n: 180, at: 'shore', s: [0.6, 1], k: [2, 6] },
      { t: 'rock1', n: 60, at: 'foot', s: [0.25, 0.6], k: [1, 3] }
    ],
    hedge: 'bush1',
    road: { t: 'lantern1', step: 1.8, d: 1 },
    enemy: 0x8f9478,
    density: 1,
    pad: 'dirt',
    litter: ['barrels1', 'crates1'],
    life: ['petals', 'birds']
  },
  // vert profond, fleurs éclatantes, eau verte
  jungle: {
    amb: 'jungle_loop',
    dust: [0.36, 0.29, 0.22],
    ground: {
      a: 'moss',
      b: 'meadow',
      road: 'mud',
      slope: 'rock',
      ua: 0.3,
      ub: 0.24,
      ur: 0.28,
      tintA: [1.35, 1.6, 1.1],
      tintB: [0.72, 0.66, 0.6],
      tintR: [1.5, 1.12, 0.78],
      tintS: [0.86, 1.0, 0.72],
      bAmt: 0.5,
      macro: [
        [0.62, 0.86, 0.72],
        [1.16, 1.16, 0.8]
      ],
      verge: [1.2, 1.06, 0.56, 0.6],
      under: [0.72, 0.72, 0.42],
      bank: [0.6, 0.56, 0.36]
    },
    hill: 2.4,
    water: { kind: 'water', deep: 0x0f6a5c, shallow: 0x58b98c },
    trees: [
      ['jungle1', 3.2],
      ['palm1', 2.4],
      ['coco1', 1.6],
      ['bamboo1', 1.6]
    ],
    small: [
      ['fern1', 3],
      ['bush_flower', 2],
      ['bush1', 2],
      ['rock1', 0.8],
      ['rock3', 0.8],
      ['log1', 0.6]
    ],
    big: ['rock_big', 'jungle1'],
    cliff: 'cliff1',
    rockTint: 0x93a078,
    leaf: {
      jungle1: [0.92, 1.12, 0.7],
      palm1: [0.9, 1.1, 0.7],
      coco1: [0.84, 0.92, 0.8],
      fern1: [0.95, 1.05, 0.7],
      bush1: [0.9, 1.1, 0.7]
    },
    cover: [
      TUFT(1500, [0x4f9a2a, 0x97c24a]),
      TUFT(500, [0x6fae34, 0xb4cc55], { at: 'road', s: [1, 1.7] }),
      { t: 'fern1', n: 240, s: [0.6, 1.05], k: [1, 5], r: 0.45 },
      { t: 'bush_flower', n: 90, s: [0.35, 0.7], k: [1, 3], at: 'wild', min: 0.5 },
      POSY('flowers1', 200, { min: 0.56 }),
      POSY('flowers2', 200, { min: 0.56 }),
      { t: 'lotus1', n: 40, at: 'water', s: [0.6, 1.1], k: [1, 5], r: 0.8, wd: 0.25 },
      { t: 'reed1', n: 360, at: 'shore', s: [0.7, 1.2], k: [2, 7] },
      { t: 'rock1', n: 60, at: 'foot', s: [0.25, 0.7], k: [1, 3] }
    ],
    enemy: 0x84986a,
    density: 1.2,
    open: 0.3,
    pad: 'mud',
    litter: ['barrels1', 'crates1'],
    life: ['parrots', 'pollen', 'rays']
  },
  // roche noire, soufre jaune, lave éclatante
  volcan: {
    amb: 'fire_loop',
    dust: [0.26, 0.23, 0.21],
    ground: {
      a: 'ash',
      b: 'lavarock',
      road: 'gravel',
      slope: 'slate',
      ua: 0.28,
      ub: 0.22,
      ur: 0.3,
      tintA: [1.22, 1.14, 1.16],
      tintB: [1.36, 1.2, 1.18],
      tintR: [0.62, 0.55, 0.5],
      tintS: [1.9, 1.6, 1.5],
      bAmt: 0.55,
      macro: [
        [0.66, 0.66, 0.74],
        [1.5, 1.34, 1.2]
      ],
      patch: [2.6, 1.9, 0.3, 0.8],
      verge: [0.8, 0.74, 0.7, 0.5],
      under: [0.8, 0.7, 0.66],
      bank: [0.5, 0.34, 0.3],
      crest: [1.5, 1.35, 1.25]
    },
    hill: 3.4,
    cracks: 1,
    water: { kind: 'lava', deep: 0xff5a14, shallow: 0xffb040 },
    trees: [
      ['dead1', 3],
      ['lava_rock1', 2.4]
    ],
    small: [
      ['lava_rock1', 4],
      ['rock2', 1],
      ['dead1', 0.8],
      ['pipes1', 0.3]
    ],
    big: ['rock_big', 'lava_rock1'],
    cliff: 'cliff1',
    rockTint: 0x6a5c58,
    cover: [
      { t: 'lava_rock1', n: 120, s: [0.2, 0.5], k: [1, 4] },
      { t: 'rock3', n: 90, s: [0.25, 0.6], k: [1, 4] },
      { t: 'lava_rock1', n: 70, at: 'shore', s: [0.2, 0.45], k: [1, 4] },
      { t: 'rock1', n: 90, at: 'foot', s: [0.25, 0.7], k: [1, 4] },
      DRY(260, [0xb09a3a, 0xd8c050], { at: 'wild', min: 0.52 })
    ],
    enemy: 0x8f8782,
    density: 0.5,
    pad: 'gravel',
    litter: ['barrels1', 'container1', 'crates1', 'barrier1'],
    life: ['embers']
  }
};
/** fiche du thème, avec les retouches propres au niveau (level.skin : objet partiel, un seul étage de fusion pour ground et water) */
const skins = new WeakMap();
export function skinOf(level) {
  let s = skins.get(level);
  if (!s) {
    const T = SKIN[level.theme],
      o = level.skin;
    s = o ? { ...T, ...o, ground: { ...T.ground, ...o.ground }, water: { ...T.water, ...o.water } } : { ...T };
    // chaque carte a ses essences dominantes : deux cartes du même thème ne se ressemblent pas
    const vary = (L, k) => L.map(([n, w], i) => [n, w * (0.35 + 1.7 * (Math.abs(Math.sin(level.seed * 12.9 + i * 78.2 + k)) % 1))]);
    if (!o?.trees) s.trees = vary(T.trees, 1);
    if (!o?.small) s.small = vary(T.small, 5);
    skins.set(level, s);
  }
  return s;
}
// burn : incendies sur les épaves et les ruines ; aurora : reflets d'aurore ; moon : virage au clair de lune (engine.js)
// az/el du soleil en degrés ; az=0 : lumière venant du haut de la carte ; cloud : force de l'ombre des nuages ; vig : assombrissement des coins
export const TIMES = {
  jour: {
    sun: 0xfff0d6,
    si: 3.7,
    az: -48,
    el: 50,
    env: 'jour',
    ei: 0.74,
    fog: 0xb4cbd8,
    fogD: 0.008,
    exp: 1.0,
    sat: 1.12,
    con: 1.07,
    tint: [1.01, 1.0, 0.98]
  },
  azur: {
    sun: 0xfff4e0,
    si: 4.4,
    az: -36,
    el: 56,
    env: 'jour',
    ei: 0.72,
    fog: 0x9fd0ee,
    fogD: 0.006,
    exp: 0.92,
    sat: 1.08,
    con: 1.07,
    tint: [1.0, 1.0, 1.01],
    cloud: 0.24
  },
  matin: {
    sun: 0xffdfae,
    si: 4.3,
    az: -66,
    el: 38,
    env: 'jour',
    ei: 0.6,
    fog: 0xd9dcc4,
    fogD: 0.008,
    exp: 1.04,
    sat: 1.08,
    con: 1.08,
    tint: [1.03, 1.01, 0.95]
  },
  midi: {
    sun: 0xfff6e6,
    si: 4.2,
    az: -20,
    el: 66,
    env: 'jour',
    ei: 0.66,
    fog: 0xe6d8b4,
    fogD: 0.008,
    exp: 0.9,
    sat: 1.06,
    con: 1.06,
    tint: [1.02, 1.0, 0.96]
  },
  dore: {
    sun: 0xffc27a,
    si: 4.3,
    az: 62,
    el: 34,
    env: 'jour',
    ei: 0.6,
    fog: 0xf0c890,
    fogD: 0.007,
    exp: 1.08,
    sat: 1.08,
    con: 1.06,
    tint: [1.05, 1.0, 0.92],
    cloud: 0.12
  },
  rose: {
    sun: 0xffb8a6,
    si: 4.5,
    az: -72,
    el: 36,
    env: 'jour',
    ei: 0.6,
    fog: 0xf2c4cf,
    fogD: 0.008,
    exp: 1.05,
    sat: 1.1,
    con: 1.08,
    tint: [1.05, 0.98, 1.03],
    cloud: 0.1
  },
  soir: {
    sun: 0xff9e62,
    si: 3.9,
    az: 66,
    el: 28,
    env: 'jour',
    ei: 0.62,
    fog: 0xd98f78,
    fogD: 0.008,
    exp: 1.06,
    sat: 1.08,
    con: 1.07,
    tint: [1.05, 0.98, 0.96],
    cloud: 0.1
  },
  brume: {
    sun: 0xf2f0d8,
    si: 2.4,
    az: -40,
    el: 46,
    env: 'foret',
    ei: 1.0,
    fog: 0xbfd0c8,
    fogD: 0.013,
    exp: 1.06,
    sat: 1.1,
    con: 1.07,
    tint: [1.0, 1.01, 0.99],
    fx: 'mist'
  },
  tempete: {
    sun: 0xf4ead8,
    si: 2.3,
    az: -35,
    el: 48,
    env: 'neige',
    ei: 0.9,
    fog: 0xc4c0b4,
    fogD: 0.013,
    exp: 1.0,
    sat: 1.08,
    con: 1.07,
    tint: [1.0, 1.0, 1.0],
    fx: 'storm'
  },
  pluie: {
    sun: 0xc8d8ea,
    si: 2.2,
    az: -30,
    el: 54,
    env: 'neige',
    ei: 0.95,
    fog: 0x7f95a4,
    fogD: 0.012,
    exp: 1.16,
    sat: 1.16,
    con: 1.1,
    tint: [0.96, 1.0, 1.05],
    fx: 'rain',
    wet: 1
  },
  nuit: {
    sun: 0x9fc0ff,
    si: 2.3,
    az: -52,
    el: 48,
    env: 'nuit',
    ei: 0.55,
    fog: 0x1c3050,
    fogD: 0.012,
    exp: 1.3,
    sat: 1.12,
    con: 1.08,
    tint: [0.86, 0.98, 1.2],
    night: 1,
    moon: 0.85
  },
  aurore: {
    sun: 0xb4e8dc,
    si: 2.4,
    az: -50,
    el: 42,
    env: 'nuit',
    ei: 1.15,
    fog: 0x3f7f8c,
    fogD: 0.014,
    exp: 0.5,
    sat: 1.12,
    con: 1.12,
    tint: [0.97, 1.02, 1.05],
    night: 0.7,
    aurora: 1.3,
    fx: 'snow'
  },
  incendie: {
    sun: 0xff8a48,
    si: 3.3,
    az: 58,
    el: 32,
    env: 'nuit',
    ei: 1.05,
    fog: 0x5a2c1c,
    fogD: 0.013,
    exp: 1.2,
    sat: 1.12,
    con: 1.1,
    tint: [1.04, 0.98, 0.95],
    night: 0.7,
    burn: 1,
    fx: 'ash'
  },
  cendres: {
    sun: 0xffc9a0,
    si: 3.3,
    az: 48,
    el: 36,
    env: 'feu',
    ei: 0.6,
    fog: 0x7a5648,
    fogD: 0.013,
    exp: 1.14,
    sat: 1.12,
    con: 1.08,
    tint: [1.05, 0.98, 0.94],
    night: 0.35,
    fx: 'ash'
  }
};
export function weatherFor(theme, time) {
  const f = TIMES[time].fx;
  if (theme === 'neige') return time === 'tempete' ? 'blizzard' : 'snow';
  if (f === 'storm') return theme === 'desert' || theme === 'canyon' ? 'sand' : 'rain';
  if (f === 'mist') return 'mist';
  if (theme === 'volcan') return 'ash';
  return f || null;
}
