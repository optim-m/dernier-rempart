// Ambiances visuelles : sols, végétation, lumière, météo. Les noms de modèles renvoient à assets/models.
// Fiche d'un thème :
//  amb, dust       son d'ambiance, couleur de la poussière et de la terre projetée
//  ground          a, b : les deux sols mêlés ; road, slope : route et parois ; u* : répétition ; tint* : teintes ; bAmt : part du sol b
//                  macro : [plages à l'ombre, plages au soleil] ; patch : [r, g, b, force] plages d'accent ; verge : [r, g, b, force] bas-côté
//                  under : sous les arbres ; bank : bord de l'eau ; crest : arête des plateaux ; us : [largeur, hauteur] de la matière des parois
//                  rock : [couleur, part d'aplat, vue de dessus au pied, plissement des strates] des parois
//  water           kind : water, sea (lagon), swamp, ice, lava ; shallow, mid, deep : couleurs du bord au large
//  trees, small    [modèle, poids] ; tall : part des arbres parmi les obstacles ; open : part des clairières autour de la carte
//  cover           couvert au sol sans effet sur le jeu (voir Scenery.cover) ; hedge : haie des champs
//  lush            [r, g, b, largeur] : prairie au bord de l'eau (oasis) ; cracks : filets de lave dans la croûte
//  cliffTint, hue  teinte des grands rochers ; teintes par modèle ([r, g, b] tirés au hasard)
//  dunes           force des grandes ondulations du sol (sable, congères)
//  leaf            teinte par modèle, en plus de l'éclat propre à chacun (scenery.js) ; leafK : éclat général du feuillage
//  far, road       grands reliefs lointains ; objet posé le long des routes hors de la carte
//  war             traces de guerre (voir battle.js) : k intensité ; craters, holes, tracks, trench : nombres ; wet : part des trous inondés ; snag : troncs calcinés
//                  block, blockK : obstacles de guerre et leur part ; props : [modèle, nombre, rayon, [écart mini, maxi à la route]] ; far : fumées lointaines [x, z, taille]
//  life            particules et oiseaux (voir render/weather.js)
const TUFT = (n, col, o) => ({ t: 'grass1', n, col, ...o }),
  DRY = (n, col, o) => ({ t: 'grass_dry', n, col, ...o }),
  POSY = (t, n, o) => ({ t, n: Math.round(n * 0.45), s: [0.5, 0.85], k: [2, 6], r: 0.45, at: 'wild', ...o });

export const SKIN = {
  // sous-bois lumineux : prairie vive, chênes et sapins, coquelicots et fleurs bleues au bord des chemins
  foret: {
    amb: 'wind_loop',
    dust: [0.4, 0.34, 0.26],
    ground: {
      sat: 0.86,
      earth: [0.21, 0.155, 0.1],
      strip: 0.8,
      a: 'meadow',
      b: 'grass',
      road: 'dirt',
      slope: 'rock',
      ua: 0.24,
      ub: 0.3,
      ur: 0.8,
      tintA: [1.02, 0.72, 0.92],
      tintB: [1.32, 1.2, 1.0],
      tintR: [1.66, 1.56, 1.42],
      tintS: [1.0, 0.94, 0.82],
      rock: [0.4, 0.2, 1, 0],
      bAmt: 0.46,
      macro: [
        [0.7, 0.8, 0.72],
        [1.14, 1.06, 0.86]
      ],
      verge: [1.0, 0.92, 0.74, 0.7],
      under: [0.86, 0.74, 0.5],
      bank: [0.5, 0.47, 0.38]
    },
    hill: 2.6,
    water: { kind: 'water', deep: 0x1d3a3c, mid: 0x2f5650, shallow: 0x6d7f5e },
    trees: [
      ['pine1', 2.4],
      ['pine2', 2.4],
      ['oak1', 3.4],
      ['birch1', 2]
    ],
    small: [
      ['bush1', 3],
      ['bush_flower', 0.35],
      ['rock1', 1.2],
      ['rock2', 1],
      ['stump1', 0.7],
      ['log1', 0.5],
      ['fern1', 1.2]
    ],
    big: ['rock_big'],
    cliff: 'cliff1',
    cliffTint: [1.05, 1.12, 1.1],
    leaf: {
      sunflower1: [0.95, 0.72, 0.66],
      oak1: [1.02, 1, 0.84],
      birch1: [1.15, 1.05, 0.7],
      pine1: [0.94, 1, 0.95],
      pine2: [0.9, 1, 1],
      bush1: [1, 1, 0.85]
    },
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
    war: {
      k: 1,
      craters: 15,
      holes: 9,
      tracks: 3,
      trench: 1.7,
      wet: 0.45,
      snag: 0.6,
      blockK: 0.42,
      block: [
        ['snag1', 2],
        ['snag2', 1.8],
        ['foxhole1', 1.3],
        ['hedgehog1', 0.8],
        ['sandbags1', 0.7],
        ['log1', 0.6]
      ],
      props: [
        ['snag1', 4, 0.2, [1, 2.8]],
        ['snag2', 2.5, 0.42, [1.2, 2.8]],
        ['wire1', 4, 0.32, [0.86, 1.3]],
        ['sandbags1', 3, 0.3, [0.86, 1.4]],
        ['pole1', 2.4, 0.5, [1, 1.8]],
        ['hedgehog1', 2, 0.36, [0.92, 1.4]]
      ],
      far: [
        [-7.5, -7, 2.4],
        [18.5, 4, 2]
      ]
    },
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
      sat: 0.88,
      earth: [0.5, 0.41, 0.28],
      a: 'beach',
      b: 'meadow',
      road: 'gravel',
      slope: 'sandrock',
      ua: 0.24,
      ub: 0.26,
      ur: 0.95,
      tintA: [0.92, 0.98, 1.06],
      tintB: [0.92, 0.74, 0.86],
      tintR: [0.8, 0.7, 0.56],
      tintS: [1.05, 0.98, 0.88],
      bAmt: 0.42,
      macro: [
        [0.88, 0.92, 0.94],
        [1.1, 1.08, 1.04]
      ],
      verge: [0.9, 0.9, 0.8, 0.65],
      under: [0.86, 0.92, 0.7],
      bank: [0.66, 0.6, 0.5],
      crest: [1.08, 1.08, 1.0]
    },
    hill: 1.6,
    water: { kind: 'sea', shallow: 0x86b3a0, mid: 0x2b8189, deep: 0x0d3c57 },
    trees: [
      ['coco1', 5],
      ['palm1', 1.6]
    ],
    small: [
      ['bush_flower', 0.5],
      ['pampas1', 1],
      ['agave1', 1.6],
      ['bush1', 1.4],
      ['rock_sea1', 0.8]
    ],
    big: ['rock_big'],
    cliff: null,
    rockTint: 0xe6d8c0,
    leaf: { coco1: [0.95, 0.9, 0.9], bush_flower: [0.56, 0.5, 0.5] },
    cover: [
      TUFT(700, [0x86b34a, 0xc4cc6a], { at: 'wild', min: 0.5 }),
      DRY(320, [0xc9bf7a, 0xe2d79a], { at: 'road' }),
      { t: 'pampas1', n: 60, s: [0.34, 0.6], k: [1, 4], at: 'wild', min: 0.52 },
      { t: 'bush_flower', n: 20, s: [0.35, 0.65], k: [1, 3], at: 'wild', min: 0.5 },
      POSY('flowers2', 160, { min: 0.55 }),
      { t: 'agave1', n: 70, s: [0.6, 1], k: [1, 3] },
      { t: 'rock_sea1', n: 40, at: 'shore', s: [0.25, 0.7], k: [1, 3] },
      { t: 'rock_sea1', n: 26, at: 'water', s: [0.5, 1.1], k: [1, 3], r: 0.7, wd: 0.5, y: -0.05 },
      { t: 'rock1', n: 50, at: 'foot', s: [0.25, 0.6], k: [1, 3] }
    ],
    road: { t: 'coco1', step: 2.1, d: 1.5 },
    war: {
      k: 0.95,
      craters: 14,
      holes: 8,
      tracks: 3,
      trench: 1.1,
      wet: 0.5,
      snag: 0.35,
      blockK: 0.42,
      block: [
        ['hedgehog1', 2.4],
        ['foxhole1', 1.3],
        ['sandbags1', 1],
        ['snag2', 0.8],
        ['crates1', 0.5]
      ],
      props: [
        ['hedgehog1', 6, 0.36, [0.92, 2.2]],
        ['wire1', 5, 0.32, [0.86, 1.5]],
        ['sandbags1', 4, 0.3, [0.86, 1.5]],
        ['snag2', 2, 0.42, [1.2, 2.8]],
        ['foxhole1', 1.6, 0.42, [1.05, 1.9]]
      ],
      far: [[19, -4, 2.2]]
    },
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
      sat: 0.8,
      earth: [0.44, 0.34, 0.22],
      a: 'beach',
      b: 'sandrock',
      road: 'gravel',
      slope: 'strata',
      ua: 0.24,
      ub: 0.22,
      ur: 0.95,
      tintA: [0.86, 0.82, 0.74],
      tintB: [1.05, 0.92, 0.74],
      tintR: [0.72, 0.62, 0.5],
      tintS: [1.12, 0.99, 0.74],
      rock: [0.42, 0.26, 0, 0.34],
      bAmt: 0.38,
      macro: [
        [0.86, 0.8, 0.76],
        [1.12, 1.08, 0.96]
      ],
      verge: [0.86, 0.8, 0.72, 0.7],
      under: [0.84, 0.92, 0.6],
      bank: [0.55, 0.56, 0.38],
      lush: [0.52, 0.74, 0.26, 0.62],
      crest: [1.1, 1.07, 0.98],
      us: [0.34, 0.62]
    },
    hill: 2.2,
    dunes: 1,
    water: { kind: 'water', shallow: 0x6f8a68, mid: 0x33625a, deep: 0x15383f, foam: 0.2 },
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
    rockTint: 0xb08a62,
    leaf: { palm1: [0.95, 1.08, 0.7], acacia1: [1, 1.05, 0.8], bush_flower: [0.56, 0.5, 0.48] },
    cover: [
      DRY(620, [0xb7a452, 0xdcc277]),
      DRY(260, [0xb7a452, 0xdcc277], { at: 'road' }),
      TUFT(420, [0x7fa33c, 0xb4bf55], { at: 'shore', s: [0.9, 1.6] }),
      { t: 'reed1', n: 260, at: 'shore', s: [0.6, 1.05], k: [2, 7] },
      { t: 'bush_flower', n: 13, at: 'shore', s: [0.4, 0.7], k: [1, 3] },
      { t: 'palm1', n: 22, at: 'shore', s: [0.5, 0.85], k: [1, 3], r: 0.5, block: true, shadow: true },
      { t: 'pampas1', n: 25, s: [0.3, 0.52], k: [1, 3], at: 'wild', min: 0.54 },
      { t: 'bush_flower', n: 16, s: [0.3, 0.55], k: [1, 2], at: 'wild', min: 0.52 },
      { t: 'bush_dry', n: 60, s: [0.45, 0.8], k: [1, 3] },
      { t: 'agave1', n: 130, s: [0.6, 1.05], k: [1, 4] },
      { t: 'rock1', n: 120, s: [0.2, 0.5], k: [1, 4] },
      { t: 'rock3', n: 60, at: 'road', s: [0.2, 0.4], k: [1, 3] },
      { t: 'rock1', n: 190, at: 'foot', s: [0.25, 0.8], k: [2, 5] }
    ],
    road: { t: 'pylon1', step: 3.4, d: 1.5 },
    war: {
      k: 0.95,
      craters: 13,
      holes: 8,
      tracks: 4,
      trench: 0.7,
      wet: 0,
      snag: 0.2,
      blockK: 0.42,
      block: [
        ['hesco1', 2],
        ['car_wreck', 1.4],
        ['foxhole1', 1.2],
        ['sandbags1', 1],
        ['hedgehog1', 0.8],
        ['wall1', 0.9]
      ],
      props: [
        ['hesco1', 3, 0.4, [0.98, 1.6]],
        ['wire1', 4, 0.32, [0.86, 1.4]],
        ['sandbags1', 4, 0.3, [0.86, 1.5]],
        ['car_wreck', 1.4, 0.55, [1.05, 2.2]],
        ['wall1', 1.5, 0.5, [1.2, 2.6]],
        ['hedgehog1', 2, 0.36, [0.92, 1.5]]
      ],
      far: [
        [-8, -4, 2.6],
        [18.5, -5, 2.2]
      ]
    },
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
      sat: 0.84,
      earth: [0.24, 0.17, 0.105],
      strip: 0.8,
      a: 'meadow',
      b: 'autumn',
      road: 'dirt',
      slope: 'rock',
      ua: 0.24,
      ub: 0.26,
      ur: 0.8,
      tintA: [1.22, 0.66, 0.8],
      tintB: [0.92, 0.84, 0.72],
      tintR: [1.74, 1.6, 1.4],
      tintS: [1.16, 0.94, 0.7],
      rock: [0.25, 0.2, 1, 0],
      bAmt: 0.5,
      macro: [
        [0.8, 0.82, 0.72],
        [1.1, 1.03, 0.86]
      ],
      verge: [1.04, 0.92, 0.7, 0.8],
      under: [0.96, 0.76, 0.52],
      bank: [0.52, 0.46, 0.36]
    },
    hill: 2.6,
    water: { kind: 'water', deep: 0x1c343a, mid: 0x34545a, shallow: 0x77805f },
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
    cliffTint: [1.05, 1.08, 1.02],
    leaf: { sunflower1: [0.95, 0.72, 0.66], bush1: [1.7, 0.84, 0.5], fern1: [1.7, 0.8, 0.5], birch_gold: [1.02, 1.1, 0.8] },
    cover: [
      TUFT(1100, [0xb08a34, 0xd8b050]),
      TUFT(600, [0xc79a3a, 0xe6c060], { at: 'road', s: [0.9, 1.6] }),
      POSY('flowers1', 170, { min: 0.6 }),
      { t: 'pampas1', n: 49, s: [0.3, 0.52], k: [1, 4], at: 'wild', min: 0.54 },
      { t: 'fern1', n: 120, at: 'tree', s: [0.6, 1], k: [1, 3] },
      { t: 'bush1', n: 80, s: [0.35, 0.6], k: [1, 4], r: 0.3 },
      { t: 'rock1', n: 70, at: 'road', s: [0.2, 0.42], k: [1, 3] },
      { t: 'rock1', n: 60, at: 'foot', s: [0.25, 0.6], k: [1, 3] },
      { t: 'reed1', n: 160, at: 'shore', s: [0.6, 1], k: [2, 6] }
    ],
    hedge: 'bush1',
    road: { t: 'fence1', step: 1.15, d: 1, rot: 90 },
    war: {
      k: 0.95,
      craters: 14,
      holes: 8,
      tracks: 3,
      trench: 1.5,
      wet: 0.5,
      snag: 0.5,
      blockK: 0.4,
      block: [
        ['wall1', 1.6],
        ['snag2', 1.4],
        ['snag1', 1.2],
        ['foxhole1', 1.2],
        ['sandbags1', 0.7],
        ['hedgehog1', 0.6]
      ],
      props: [
        ['snag1', 3, 0.2, [1, 2.8]],
        ['snag2', 2, 0.42, [1.2, 2.8]],
        ['wall1', 2, 0.5, [1.2, 2.6]],
        ['wire1', 4, 0.32, [0.86, 1.3]],
        ['sandbags1', 3, 0.3, [0.86, 1.4]],
        ['pole1', 2.4, 0.5, [1, 1.8]]
      ],
      far: [
        [-7.5, -7, 2.4],
        [18.5, 2, 2]
      ]
    },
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
      sat: 0.8,
      mud: 0.6,
      earth: [0.12, 0.095, 0.075],
      a: 'snow',
      b: 'snow',
      road: 'mud',
      slope: 'rock',
      ua: 0.24,
      ub: 0.15,
      ur: 0.7,
      tintA: [0.86, 0.92, 1.0],
      tintB: [0.74, 0.84, 1.0],
      tintR: [0.9, 0.86, 0.86],
      tintS: [0.82, 0.88, 0.98],
      bAmt: 0.4,
      macro: [
        [0.8, 0.87, 0.98],
        [1.02, 1.01, 1.0]
      ],
      verge: [0.86, 0.9, 0.96, 0.6],
      under: [0.7, 0.8, 0.96],
      bank: [0.72, 0.86, 1.0],
      crest: [1.06, 1.07, 1.1]
    },
    hill: 3.2,
    exp: 0.9,
    snow: 0.55,
    dunes: 0.7,
    snowLeaf: { pine1: 0.12, dead1: 0.4, grass_dry: 0.3, bush_dry: 0.35 },
    water: { kind: 'ice', deep: 0x2a5468, shallow: 0x9dbcc8 },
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
    cliffTint: [1.15, 1.32, 1.55],
    cover: [
      DRY(360, [0xb09a62, 0xd8c890]),
      DRY(200, [0xb09a62, 0xd8c890], { at: 'road' }),
      { t: 'ice1', n: 60, s: [0.2, 0.5], k: [1, 4], at: 'wild', min: 0.5 },
      { t: 'rock1', n: 90, s: [0.25, 0.55], k: [1, 3] },
      { t: 'rock1', n: 80, at: 'foot', s: [0.3, 0.8], k: [1, 4] },
      { t: 'pine_snow', n: 34, s: [0.16, 0.34], k: [1, 3], r: 0.45, at: 'wild', min: 0.52, shadow: true }
    ],
    road: { t: 'pylon1', step: 3.4, d: 1.5 },
    war: {
      k: 1,
      craters: 15,
      holes: 8,
      tracks: 4,
      trench: 1.6,
      wet: 0.1,
      snag: 0.6,
      blockK: 0.42,
      block: [
        ['snag1', 1.8],
        ['snag2', 1.4],
        ['foxhole1', 1.4],
        ['hedgehog1', 1.2],
        ['sandbags1', 1]
      ],
      props: [
        ['snag1', 4, 0.2, [1, 2.8]],
        ['snag2', 2, 0.42, [1.2, 2.8]],
        ['wire1', 5, 0.32, [0.86, 1.4]],
        ['sandbags1', 4, 0.3, [0.86, 1.5]],
        ['hedgehog1', 3, 0.36, [0.92, 1.5]],
        ['pole1', 1.6, 0.5, [1, 1.8]]
      ],
      far: [
        [-7.5, -7, 2.4],
        [18.5, 4, 2]
      ]
    },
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
      sat: 0.76,
      earth: [0.4, 0.2, 0.115],
      a: 'redsand',
      b: 'redrock',
      road: 'sand',
      slope: 'strata',
      ua: 0.24,
      ub: 0.36,
      ur: 0.7,
      tintA: [0.9, 0.93, 0.92],
      tintB: [0.92, 0.88, 0.86],
      tintR: [0.86, 0.76, 0.66],
      tintS: [1.24, 0.94, 0.8],
      rock: [0.8, 0.24, 0, 0.26],
      bAmt: 0.42,
      macro: [
        [0.8, 0.76, 0.8],
        [1.06, 1.05, 0.98]
      ],
      verge: [0.86, 0.8, 0.74, 0.7],
      under: [0.84, 0.9, 0.6],
      bank: [0.52, 0.5, 0.36],
      lush: [0.56, 0.72, 0.28, 0.5],
      crest: [1.12, 1.08, 1.02],
      us: [0.34, 0.6]
    },
    hill: 3.4,
    water: { kind: 'water', shallow: 0x748a6c, mid: 0x36645c, deep: 0x173a40, foam: 0.2 },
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
    war: {
      k: 0.9,
      craters: 12,
      holes: 8,
      tracks: 3,
      trench: 0.6,
      wet: 0,
      snag: 0.2,
      blockK: 0.4,
      block: [
        ['hesco1', 1.8],
        ['foxhole1', 1.3],
        ['sandbags1', 1.2],
        ['hedgehog1', 1],
        ['car_wreck', 0.7]
      ],
      props: [
        ['hesco1', 3, 0.4, [0.98, 1.6]],
        ['wire1', 4, 0.32, [0.86, 1.4]],
        ['sandbags1', 4, 0.3, [0.86, 1.5]],
        ['hedgehog1', 2, 0.36, [0.92, 1.5]],
        ['car_wreck', 1, 0.55, [1.05, 2.2]]
      ],
      far: [[-8, -6, 2.4]]
    },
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
      sat: 0.74,
      earth: [0.2, 0.18, 0.155],
      a: 'paving',
      b: 'grass',
      road: 'asphalt',
      slope: 'concrete',
      ua: 0.55,
      ub: 0.3,
      ur: 0.36,
      tintA: [1.06, 1.02, 0.98],
      tintB: [1.1, 1.06, 0.9],
      tintR: [0.74, 0.76, 0.82],
      bAmt: 0.4,
      lines: 1,
      macro: [
        [0.8, 0.83, 0.88],
        [1.04, 1.02, 0.98]
      ],
      verge: [1.02, 1.0, 0.96, 0.5],
      under: [0.8, 0.82, 0.68],
      bank: [0.7, 0.72, 0.74]
    },
    hill: 0.5,
    water: { kind: 'water', deep: 0x14292f, mid: 0x27424a, shallow: 0x52655f, foam: 0.5 },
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
      [2.1, 1.4, 0.95],
      [2.0, 1.65, 1.05],
      [1.15, 1.5, 1.8],
      [1.95, 1.2, 1.0],
      [1.2, 1.6, 1.25],
      [1.85, 1.75, 1.55]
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
    war: {
      k: 1,
      craters: 13,
      holes: 12,
      tracks: 0,
      trench: 0,
      wet: 0.45,
      snag: 0.25,
      blockK: 0.45,
      block: [
        ['wall1', 2.4],
        ['rubble1', 1.6],
        ['hedgehog1', 1.2],
        ['sandbags1', 1.2],
        ['hesco1', 0.6]
      ],
      props: [
        ['wall1', 3, 0.5, [1.1, 2.6]],
        ['rubble1', 3, 0.5, [1.05, 2.6]],
        ['hedgehog1', 4, 0.36, [0.92, 1.3]],
        ['sandbags1', 5, 0.3, [0.86, 1.3]],
        ['wire1', 3, 0.32, [0.86, 1.2]]
      ],
      far: [
        [-6.5, -8, 2.8],
        [17, 1, 2.4]
      ]
    },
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
      sat: 0.86,
      earth: [0.22, 0.16, 0.11],
      a: 'meadow',
      b: 'petals',
      road: 'stonepath',
      slope: 'rock',
      ua: 0.24,
      ub: 0.24,
      ur: 0.5,
      tintA: [0.94, 0.78, 1.0],
      tintB: [0.95, 0.88, 0.96],
      tintR: [1.02, 0.99, 0.92],
      tintS: [0.96, 1.0, 0.94],
      bAmt: 0.5,
      macro: [
        [0.76, 0.88, 0.82],
        [1.08, 1.04, 0.96]
      ],
      verge: [0.98, 0.96, 0.76, 0.7],
      under: [1.08, 0.86, 0.94],
      bank: [0.52, 0.5, 0.4]
    },
    hill: 2.6,
    water: { kind: 'water', deep: 0x1c3b3a, mid: 0x325c54, shallow: 0x74876a },
    trees: [
      ['cherry1', 4],
      ['cherry2', 2.2],
      ['bamboo1', 1.8],
      ['pine1', 0.7]
    ],
    small: [
      ['bush1', 2],
      ['bush_flower', 0.6],
      ['rock1', 1.2],
      ['rock2', 1],
      ['lantern1', 0.5],
      ['fern1', 1]
    ],
    big: ['rock_big'],
    cliff: 'cliff1',
    cliffTint: [1.05, 1.14, 1.14],
    leaf: {
      cherry1: [1.02, 0.95, 0.98],
      cherry2: [1.02, 0.98, 0.98],
      bush_flower: [0.64, 0.6, 0.6],
      flowers2: [0.86, 0.82, 0.8],
      lotus1: [0.62, 0.55, 0.5]
    },
    cover: [
      TUFT(1000, [0x7faa3e, 0xb8c85c]),
      TUFT(450, [0x8fb046, 0xc6cf66], { at: 'road', s: [0.9, 1.5] }),
      POSY('flowers2', 420, { min: 0.53 }),
      POSY('flowers2', 120, { at: 'road', k: [2, 5] }),
      { t: 'bush_flower', n: 28, s: [0.35, 0.6], k: [1, 3], r: 0.3, at: 'wild', min: 0.52 },
      { t: 'bamboo1', n: 24, s: [0.3, 0.45], k: [2, 5], r: 0.5, at: 'wild', min: 0.6 },
      { t: 'rock1', n: 70, at: 'road', s: [0.2, 0.4], k: [1, 3] },
      { t: 'lotus1', n: 34, at: 'water', s: [0.35, 0.6], k: [1, 4], r: 0.7, wd: 0.3 },
      { t: 'reed1', n: 180, at: 'shore', s: [0.6, 1], k: [2, 6] },
      { t: 'rock1', n: 60, at: 'foot', s: [0.25, 0.6], k: [1, 3] }
    ],
    hedge: 'bush1',
    road: { t: 'lantern1', step: 1.8, d: 1 },
    war: {
      k: 0.8,
      craters: 11,
      holes: 6,
      tracks: 2,
      trench: 1.1,
      wet: 0.5,
      snag: 0.4,
      blockK: 0.36,
      block: [
        ['snag2', 1.4],
        ['foxhole1', 1.4],
        ['wall1', 1],
        ['snag1', 1],
        ['sandbags1', 1]
      ],
      props: [
        ['snag1', 2, 0.2, [1, 2.8]],
        ['snag2', 2, 0.42, [1.2, 2.8]],
        ['wire1', 3, 0.32, [0.86, 1.3]],
        ['sandbags1', 4, 0.3, [0.86, 1.4]],
        ['wall1', 1, 0.5, [1.2, 2.6]]
      ],
      far: [[-7.5, -7, 2]]
    },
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
      sat: 0.84,
      earth: [0.19, 0.125, 0.075],
      mud: 0.8,
      strip: 0.6,
      a: 'moss',
      b: 'meadow',
      road: 'mud',
      slope: 'rock',
      ua: 0.3,
      ub: 0.24,
      ur: 0.7,
      tintA: [1.12, 1.26, 0.96],
      tintB: [0.7, 0.64, 0.62],
      tintR: [1.45, 1.2, 0.95],
      tintS: [0.82, 0.92, 0.72],
      bAmt: 0.5,
      macro: [
        [0.62, 0.8, 0.7],
        [1.1, 1.1, 0.82]
      ],
      verge: [1.0, 0.94, 0.62, 0.8],
      under: [0.72, 0.72, 0.5],
      bank: [0.5, 0.46, 0.3]
    },
    hill: 2.4,
    water: { kind: 'water', deep: 0x16281f, mid: 0x30452f, shallow: 0x666846 },
    trees: [
      ['jungle1', 3.2],
      ['palm1', 2.4],
      ['coco1', 1.6],
      ['bamboo1', 1.6]
    ],
    small: [
      ['fern1', 3],
      ['bush_flower', 0.8],
      ['bush1', 2],
      ['rock1', 0.8],
      ['rock3', 0.8],
      ['log1', 0.6]
    ],
    big: ['rock_big', 'jungle1'],
    cliff: 'cliff1',
    rockTint: 0x8a9474,
    leaf: {
      jungle1: [0.92, 1.12, 0.7],
      palm1: [0.9, 1.1, 0.7],
      coco1: [0.84, 0.92, 0.8],
      fern1: [0.95, 1.05, 0.7],
      bush1: [0.9, 1.1, 0.7],
      bush_flower: [0.56, 0.58, 0.52],
      lotus1: [0.6, 0.55, 0.45]
    },
    cover: [
      TUFT(1500, [0x4f9a2a, 0x97c24a]),
      TUFT(500, [0x6fae34, 0xb4cc55], { at: 'road', s: [1, 1.7] }),
      { t: 'fern1', n: 240, s: [0.6, 1.05], k: [1, 5], r: 0.45 },
      { t: 'bush_flower', n: 40, s: [0.35, 0.7], k: [1, 3], at: 'wild', min: 0.5 },
      POSY('flowers1', 200, { min: 0.56 }),
      POSY('flowers2', 200, { min: 0.56 }),
      { t: 'lotus1', n: 26, at: 'water', s: [0.35, 0.65], k: [1, 5], r: 0.8, wd: 0.25 },
      { t: 'reed1', n: 360, at: 'shore', s: [0.7, 1.2], k: [2, 7] },
      { t: 'rock1', n: 60, at: 'foot', s: [0.25, 0.7], k: [1, 3] }
    ],
    war: {
      k: 1,
      craters: 16,
      holes: 9,
      tracks: 3,
      trench: 1.2,
      wet: 0.9,
      snag: 0.7,
      blockK: 0.4,
      block: [
        ['snag1', 2.2],
        ['snag2', 2],
        ['foxhole1', 1.6],
        ['sandbags1', 1]
      ],
      props: [
        ['snag1', 5, 0.2, [1, 2.8]],
        ['snag2', 3, 0.42, [1.2, 2.8]],
        ['wire1', 4, 0.32, [0.86, 1.3]],
        ['sandbags1', 4, 0.3, [0.86, 1.4]],
        ['foxhole1', 1.6, 0.42, [1.05, 1.9]]
      ],
      far: [[18.5, 0, 2.2]]
    },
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
      sat: 0.8,
      earth: [0.1, 0.085, 0.08],
      a: 'ash',
      b: 'lavarock',
      road: 'gravel',
      slope: 'slate',
      ua: 0.28,
      ub: 0.22,
      ur: 0.95,
      tintA: [1.12, 1.08, 1.08],
      tintB: [1.2, 1.12, 1.1],
      tintR: [0.6, 0.55, 0.52],
      tintS: [0.98, 0.92, 0.89],
      rock: [0.4, 0.1, 1, 0],
      bAmt: 0.55,
      macro: [
        [0.68, 0.68, 0.72],
        [1.34, 1.24, 1.16]
      ],
      patch: [1.5, 1.24, 0.52, 0.6],
      verge: [0.8, 0.74, 0.7, 0.5],
      under: [0.8, 0.7, 0.66],
      bank: [0.5, 0.34, 0.3],
      crest: [1.08, 1.02, 1.0]
    },
    hill: 3.4,
    cracks: 0.4,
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
    war: {
      k: 0.9,
      craters: 13,
      holes: 8,
      tracks: 3,
      trench: 0.7,
      wet: 0,
      snag: 0.5,
      blockK: 0.42,
      block: [
        ['hesco1', 1.6],
        ['hedgehog1', 1.4],
        ['foxhole1', 1.2],
        ['sandbags1', 1],
        ['snag1', 0.8]
      ],
      props: [
        ['hesco1', 3, 0.4, [0.98, 1.6]],
        ['wire1', 4, 0.32, [0.86, 1.4]],
        ['sandbags1', 4, 0.3, [0.86, 1.5]],
        ['hedgehog1', 4, 0.36, [0.92, 1.6]],
        ['snag1', 2, 0.2, [1, 2.8]]
      ],
      far: [[-7.5, -6, 2.4]]
    },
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
    sun: 0xfff0da,
    si: 3.9,
    az: -48,
    el: 50,
    env: 'jour',
    ei: 0.66,
    fog: 0xa9b6b8,
    fogD: 0.016,
    exp: 1.0,
    sat: 1.02,
    con: 1.12,
    tint: [1.02, 1.0, 0.97]
  },
  azur: {
    sun: 0xfff2dc,
    si: 4.5,
    az: -36,
    el: 56,
    env: 'jour',
    ei: 0.64,
    fog: 0xa4b8c2,
    fogD: 0.014,
    exp: 0.92,
    sat: 1.02,
    con: 1.12,
    tint: [1.01, 1.0, 0.98],
    cloud: 0.26
  },
  matin: {
    sun: 0xffe0b4,
    si: 4.3,
    az: -66,
    el: 38,
    env: 'jour',
    ei: 0.56,
    fog: 0xc6c4ae,
    fogD: 0.0145,
    exp: 1.04,
    sat: 1.0,
    con: 1.12,
    tint: [1.03, 1.0, 0.95]
  },
  midi: {
    sun: 0xfff4e2,
    si: 4.3,
    az: -20,
    el: 66,
    env: 'jour',
    ei: 0.6,
    fog: 0xcfc2a2,
    fogD: 0.016,
    exp: 0.9,
    sat: 0.98,
    con: 1.12,
    tint: [1.02, 1.0, 0.96]
  },
  dore: {
    sun: 0xffca8c,
    si: 4.3,
    az: 62,
    el: 34,
    env: 'jour',
    ei: 0.56,
    fog: 0xd2b184,
    fogD: 0.0135,
    exp: 1.04,
    sat: 0.98,
    con: 1.11,
    tint: [1.04, 1.0, 0.93],
    cloud: 0.12
  },
  rose: {
    sun: 0xffc0a8,
    si: 4.4,
    az: -72,
    el: 36,
    env: 'jour',
    ei: 0.58,
    fog: 0xd3b3b2,
    fogD: 0.0135,
    exp: 1.03,
    sat: 1.0,
    con: 1.12,
    tint: [1.04, 0.985, 1.0],
    cloud: 0.1
  },
  soir: {
    sun: 0xffa56c,
    si: 4.0,
    az: 66,
    el: 28,
    env: 'jour',
    ei: 0.58,
    fog: 0xb98a74,
    fogD: 0.0145,
    exp: 1.05,
    sat: 0.98,
    con: 1.12,
    tint: [1.04, 0.985, 0.96],
    cloud: 0.1
  },
  brume: {
    sun: 0xf2f0d8,
    si: 2.4,
    az: -40,
    el: 46,
    env: 'foret',
    ei: 1.0,
    fog: 0xacb8b2,
    fogD: 0.017,
    exp: 1.06,
    sat: 0.98,
    con: 1.1,
    tint: [1.0, 1.0, 0.98],
    fx: 'mist'
  },
  tempete: {
    sun: 0xf4ead8,
    si: 2.3,
    az: -35,
    el: 48,
    env: 'neige',
    ei: 0.9,
    fog: 0xb0a997,
    fogD: 0.022,
    exp: 1.0,
    sat: 0.94,
    con: 1.1,
    tint: [1.02, 1.0, 0.96],
    fx: 'storm'
  },
  pluie: {
    sun: 0xc8d8ea,
    si: 2.2,
    az: -30,
    el: 54,
    env: 'foret', // ciel couvert et gris : pas de coin de soleil à refléter dans le sol mouillé
    ei: 0.82,
    fog: 0x6f7f88,
    fogD: 0.02,
    exp: 1.14,
    sat: 1.0,
    con: 1.14,
    tint: [0.97, 1.0, 1.03],
    fx: 'rain',
    wet: 1
  },
  nuit: {
    sun: 0xb4c8ee,
    si: 2.5,
    az: -52,
    el: 48,
    env: 'nuit',
    ei: 0.6,
    fog: 0x1d2936,
    fogD: 0.018,
    exp: 1.32,
    sat: 0.9,
    con: 1.14,
    tint: [0.93, 0.99, 1.1],
    night: 1,
    moon: 0.5
  },
  aurore: {
    sun: 0xc2dede,
    si: 2.4,
    az: -50,
    el: 42,
    env: 'nuit',
    ei: 1.15,
    fog: 0x3a5a64,
    fogD: 0.02,
    exp: 0.5,
    sat: 0.94,
    con: 1.14,
    tint: [0.98, 1.01, 1.03],
    night: 0.7,
    aurora: 0.5,
    fx: 'snow'
  },
  incendie: {
    sun: 0xff9a5c,
    si: 3.3,
    az: 58,
    el: 32,
    env: 'nuit',
    ei: 1.05,
    fog: 0x4a2c20,
    fogD: 0.02,
    exp: 1.2,
    sat: 0.96,
    con: 1.14,
    tint: [1.03, 0.98, 0.96],
    night: 0.7,
    burn: 1,
    fx: 'ash'
  },
  cendres: {
    sun: 0xffcfaa,
    si: 3.3,
    az: 48,
    el: 36,
    env: 'feu',
    ei: 0.6,
    fog: 0x66503f,
    fogD: 0.02,
    exp: 1.14,
    sat: 0.96,
    con: 1.13,
    tint: [1.03, 0.99, 0.95],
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
