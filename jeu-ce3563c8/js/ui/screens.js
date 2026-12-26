// Écrans hors jeu : titre, campagne, briefing, recherche, encyclopédie, réglages, pause, résultat, chargement.
import { h, icon, num, dec, stars, pic, vignette, plu, short } from './dom.js';
import { LEVELS, THEMES, THEME_ORDER, DIFFS, UNLOCKS } from '../data/levels.js';
import { TIMES } from '../data/themes.js';
import { TECH, TECH_TOTAL, techCost, ABILITIES, ABILITY_ORDER } from '../data/tech.js';
import { TOWERS, TRAPS, TOWER_ORDER, TRAP_ORDER, towerStats } from '../data/towers.js';
import { ENEMIES, MULT } from '../data/enemies.js';
import { enemyTypes } from '../render/stage.js';
import { statRows } from './hud.js';
import { ecran } from './ecran.js';
import { VERSION, DATE, EMPREINTE } from '../version.js';

const TIMEN = {
  jour: 'Plein jour',
  matin: 'Matin',
  midi: 'Midi',
  azur: 'Plein soleil',
  rose: 'Aube rose',
  dore: 'Heure dorée',
  soir: 'Fin de journée',
  brume: 'Brume',
  tempete: 'Tempête',
  pluie: 'Pluie',
  nuit: 'Nuit',
  aurore: 'Aurore',
  incendie: 'Incendies',
  cendres: 'Pluie de cendres'
};
const TIPS = [
  'L’obusier et les roquettes GMLRS sont aveugles de près : garde-les en retrait de la route.',
  'Un radar au centre d’un groupe de tours vaut souvent mieux qu’une tour de plus.',
  'Appeler la vague suivante en avance rapporte un bonus de crédits.',
  'Les balles ricochent sur les chars. Canon, missiles et railgun les percent.',
  'Les barbelés gardent l’infanterie plus longtemps sous le feu.',
  'Le sniper vise par défaut l’ennemi le plus solide. Change sa cible si besoin.',
  'Les drones ignorent la route : garde toujours une défense près du QG.',
  'Une tour qui combat longtemps monte en grade et frappe plus fort.',
  'Le brouilleur ralentit la cadence de tes tours. À éliminer en priorité.',
  'Deux tours de niveau 3 valent souvent mieux que six tours de niveau 1.',
  'Les bonnes cases, au bord d’un virage, sont rares : améliore d’abord les tours qui les occupent.',
  'Une tour posée sur une hauteur porte 15 % plus loin.',
  'Le minigun met un instant à monter en régime : installe-le là où l’ennemi reste longtemps à portée.',
  'Le Javelin plonge sur le toit des chars, là où le blindage est le plus mince.',
  'Garde la passe d’A-10 pour une colonne engagée dans une ligne droite.',
  'Dans un tunnel, l’ennemi est à l’abri de tout. Concentre tes tours à la sortie.',
  'Touche la carte deux fois pour voir de près, encore deux fois pour revenir.',
  'Le bouton caméra filme le combat au ras du sol. Tu peux toujours lancer une vague ou une frappe.',
  'Pour une frappe, garde le doigt posé : la zone touchée s’affiche et le suit. Elle part quand tu relâches.',
  'Un camion détruit libère ses soldats. Un obus en plein plateau en tue la plupart à bord, une rafale de balles presque aucun.',
  'Un fantassin qui passe abîme peu le QG. Un char ou un transport, beaucoup.',
  'Contre une section entière, rien ne vaut l’obusier, le mortier et la mitrailleuse rotative.'
];
const CMD = [
  ['Construire', 'Glisse une carte de la barre jusqu’à une case, ou touche la carte puis la case.'],
  ['Tour', 'Touche-la pour l’améliorer, changer sa cible ou la vendre, même en pleine vague.'],
  ['Pause', 'Elle fige la bataille, pas les commandes : construis, améliore et vise sans te presser. Lancer l’assaut la termine.'],
  ['Se déplacer', 'Glisse un doigt sur la carte. Le bouton Centrer ramène la vue d’ensemble.'],
  ['Voir de près', 'Pince, ou touche deux fois l’endroit voulu. Deux touches encore pour revenir.'],
  ['Paysage', 'Le bouton Paysage tourne le jeu, même si la rotation de l’iPhone est verrouillée.'],
  ['Caméra', 'Le bouton filme le combat au ras du sol. Vagues et frappes restent sous la main ; touche l’écran pour reprendre la vue.'],
  ['Frappe', 'Touche son bouton, pose le doigt sur la carte : la zone s’affiche et le suit. Relâche pour frapper, ou sur la barre pour annuler.'],
  ['Vagues', 'Touche leur frise pour voir ce qui arrive. Lancer l’assaut en avance rapporte des crédits.']
];
/** réglages, rangés en quatre volets courts */
const VOLETS = [
  ['ecran', 'Écran'],
  ['jeu', 'Son et jeu'],
  ['aide', 'Aide'],
  ['svg', 'Sauvegarde']
];
const CLS = { inf: 'Infanterie', light: 'Blindage léger', heavy: 'Blindage lourd', air: 'Aérien' },
  DT = { bullet: 'balles', ap: 'perforant', he: 'explosif', fire: 'feu', energy: 'énergie' };
const B = (label, on, c = '', ic) => h('button', { class: 'cta ' + c, type: 'button', onclick: on }, ic && icon(ic), h('span', null, label));

export class Screens {
  constructor(g) {
    this.g = g;
    this.el = h('div', { class: 'screens' });
    this.name = null;
  }
  show(name, node, c = '') {
    this.name = name;
    this.el.className = 'screens on s-' + name + ' ' + c;
    this.el.replaceChildren(node);
    node.scrollTop = 0;
  }
  /** redessine l'écran en gardant la position de défilement */
  redraw(f) {
    const y = this.el.querySelector('.scroll')?.scrollTop || 0;
    f();
    const e = this.el.querySelector('.scroll');
    if (e) e.scrollTop = y;
  }
  hide() {
    this.name = null;
    this.el.className = 'screens';
    this.el.replaceChildren();
  }
  click(f) {
    return () => {
      this.g.audio.ui('click', 0.5);
      f();
    };
  }
  bar(title, back, right) {
    return h(
      'header',
      { class: 'bar' },
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Retour', onclick: this.click(back) }, icon('back')),
      h('h2', null, title),
      right || h('span', { class: 'sp' })
    );
  }
  version() {
    return h('p', { class: 'ver' }, `Version ${VERSION} (${DATE}, ${EMPREINTE})`);
  }
  /** choix entre deux à quatre valeurs, sur une ligne */
  seg(L, val, on) {
    return h(
      'div',
      { class: 'seg' },
      L.map(([k, n]) =>
        h(
          'button',
          {
            type: 'button',
            class: val === k ? 'on' : '',
            onclick: () => {
              this.g.audio.ui('click', 0.5);
              on(k);
            }
          },
          n
        )
      )
    );
  }
  /** sens de l'écran ; le réglage reste le même que le bouton du jeu */
  sens(again) {
    return this.seg(
      [
        ['auto', 'Auto'],
        ['port', 'Portrait'],
        ['land', 'Paysage']
      ],
      this.g.save.d.set.ecran,
      k => {
        this.g.turnScreen(k);
        again();
      }
    );
  }
  /** change un réglage oui ou non, tout de suite */
  flip(k, val = !this.g.save.d.set[k]) {
    const g = this.g;
    g.save.d.set[k] = val;
    if (k === 'vivid') g.save.d.set.img = true;
    g.save.write();
    g.applySettings();
    g.audio.ui('click', 0.5);
  }
  /** action à confirmer : le premier appui change le libellé, le second exécute */
  twice(ask, f) {
    let sure = 0;
    return e => {
      this.g.audio.ui('click', 0.6);
      if (sure) return f();
      sure = 1;
      const b = e.currentTarget;
      (b.querySelector('span') || b).textContent = ask;
      b.classList.add('ask');
    };
  }
  /** prochaine vague d'une partie enregistrée */
  next(r) {
    return r.endless ? r.wave + 1 : Math.min(r.wave + 1, LEVELS[r.level - 1].waves);
  }
  starCount() {
    const s = this.g.save;
    return h('span', { class: 'sc' }, icon('star'), h('b', null, s.total()));
  }

  title() {
    const g = this.g,
      s = g.save,
      r = s.d.run,
      L = r && LEVELS[r.level - 1];
    this.show(
      'title',
      h(
        'div',
        { class: 'title' },
        h('div', { class: 'logo' }, h('small', null, 'Défense tactique'), h('h1', null, h('span', null, 'Dernier'), h('span', null, 'Rempart'))),
        h(
          'div',
          { class: 'menu' },
          r
            ? h(
                'button',
                { class: 'cta hot two', type: 'button', onclick: this.click(() => g.resume()) },
                icon('play'),
                h('span', null, 'Reprendre', h('small', null, `${L.name}, vague ${this.next(r)}`))
              )
            : null,
          B(
            s.total() ? 'Campagne' : 'Commencer la campagne',
            this.click(() => this.campaign()),
            r ? '' : 'hot',
            'flag'
          ),
          h(
            'div',
            { class: 'row' },
            h(
              'button',
              { class: 'cta sm', type: 'button', onclick: this.click(() => this.research(() => this.title())) },
              icon('flask'),
              h('span', null, 'Recherche'),
              s.free > 0 ? h('i', { class: 'dot' }, s.free) : null
            ),
            h(
              'button',
              { class: 'cta sm', type: 'button', onclick: this.click(() => this.codex('t', () => this.title())) },
              icon('book'),
              h('span', null, 'Encyclopédie')
            ),
            h(
              'button',
              { class: 'cta sm', type: 'button', onclick: this.click(() => this.settings(() => this.title())) },
              icon('gear'),
              h('span', null, 'Réglages')
            )
          )
        ),
        h(
          'button',
          {
            class: 'btn tour',
            type: 'button',
            'aria-label': 'Tourner l’écran',
            onclick: () => {
              g.turnScreen();
              this.title();
            }
          },
          icon('turn'),
          h('small', null, ecran.land ? 'Portrait' : 'Paysage')
        ),
        h('div', { class: 'tl' }, (this.loadE = h('span')), this.version())
      )
    );
  }
  campaign(theme) {
    const g = this.g,
      s = g.save,
      cur = theme || LEVELS[Math.min(s.front, LEVELS.length) - 1].theme,
      tabs = h(
        'nav',
        { class: 'tabs' },
        THEME_ORDER.map(t => {
          const f = LEVELS.find(l => l.theme === t).id,
            op = s.open(f),
            n = LEVELS.filter(l => l.theme === t).reduce((a, l) => a + s.bestOf(l.id), 0);
          return h(
            'button',
            { type: 'button', class: (t === cur ? 'on' : '') + (op ? '' : ' lk'), onclick: this.click(() => this.campaign(t)) },
            THEMES[t].short,
            op ? h('small', null, `${n}/15`) : icon('lock')
          );
        })
      );
    const list = LEVELS.filter(l => l.theme === cur).map(l => {
      const op = s.open(l.id),
        n = s.bestOf(l.id);
      return h(
        'button',
        {
          class: 'lvl' + (op ? '' : ' lk') + (l.boss ? ' bs' : '') + (l.id === s.front && n === 0 ? ' nx' : ''),
          type: 'button',
          disabled: !op,
          onclick: this.click(() => this.brief(l))
        },
        h('img', { src: `assets/ui/m_${l.id}.webp`, alt: '', loading: 'lazy', decoding: 'async' }),
        h('span', { class: 'no' }, l.id),
        h('span', { class: 'lt' }, h('b', null, l.name), h('small', null, `${l.waves} vagues, ${TIMEN[l.time].toLowerCase()}`)),
        op ? stars(n) : icon('lock', 'lki'),
        l.boss ? h('span', { class: 'bg' }, icon('scope'), 'Cible majeure') : null
      );
    });
    this.show(
      'campaign',
      h(
        'div',
        { class: 'page' },
        this.bar('Campagne', () => this.g.title(), this.starCount()),
        tabs,
        h(
          'div',
          { class: 'scroll' },
          h('div', { class: 'th' }, h('h3', null, THEMES[cur].name), h('p', null, THEMES[cur].sub)),
          h('div', { class: 'lvls' }, list)
        )
      ),
      'full'
    );
    tabs.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }
  brief(l, diff) {
    const g = this.g,
      s = g.save,
      types = enemyTypes(l).sort((a, b) => ENEMIES[a].w - ENEMIES[b].w);
    let d = diff || this.diff || 'normal',
      endless = false;
    const won = s.bestOf(l.id) > 0;
    if (d !== 'normal' && !won) d = 'normal';
    const dl = h('div', { class: 'dfs' }),
      modeB = h('button', {
        class: 'md2',
        type: 'button',
        disabled: !won,
        onclick: this.click(() => {
          endless = !endless;
          draw();
        })
      });
    const news = [...TOWER_ORDER, ...TRAP_ORDER].filter(t => UNLOCKS[t] === l.id && l.id > 1),
      draw = () => {
        dl.replaceChildren(
          ...DIFFS.map(q =>
            h(
              'button',
              {
                type: 'button',
                class: q.id === d ? 'on' : '',
                disabled: q.id !== 'normal' && !won,
                onclick: this.click(() => {
                  d = this.diff = q.id;
                  draw();
                })
              },
              h('b', null, q.name),
              stars(s.starsOf(l.id, q.id), 'xs')
            )
          )
        );
        modeB.className = 'md2' + (endless ? ' on' : '');
        modeB.replaceChildren(
          icon('infinite'),
          h(
            'span',
            null,
            h('b', null, 'Mode sans fin'),
            h(
              'small',
              null,
              won ? (s.d.best[l.id] ? `Record : vague ${s.d.best[l.id]}` : 'Tiens le plus longtemps possible') : 'Gagne d’abord cette carte'
            )
          ),
          h('i', { class: 'sw' + (endless ? ' on' : '') })
        );
        de.textContent = DIFFS.find(q => q.id === d).desc;
      },
      de = h('p', { class: 'de' });
    draw();
    this.show(
      'brief',
      h(
        'div',
        { class: 'page' },
        this.bar(`Opération ${l.id}`, () => this.campaign(l.theme)),
        h(
          'div',
          { class: 'scroll' },
          h(
            'div',
            { class: 'hero' },
            h('img', { src: `assets/ui/m_${l.id}.webp`, alt: '' }),
            h(
              'div',
              null,
              h('h3', null, l.name),
              h('p', null, `${THEMES[l.theme].name}. ${TIMEN[l.time]}, ${l.waves} vagues, ${num(l.money + (s.d.tech.logi || 0) * 60)} crédits.`)
            )
          ),
          h('h4', null, 'Forces ennemies'),
          h(
            'div',
            { class: 'foes' },
            types.map(t => h('span', { class: ENEMIES[t].boss ? 'b' : '' }, pic('e', t, ''), h('small', null, ENEMIES[t].name)))
          ),
          news.length
            ? [
                h('h4', null, 'Nouvel équipement'),
                h(
                  'div',
                  { class: 'foes nw' },
                  news.map(t => h('span', null, pic('t', t, ''), h('small', null, (TOWERS[t] || TRAPS[t]).name)))
                )
              ]
            : null,
          h('h4', null, 'Difficulté'),
          dl,
          de,
          modeB
        ),
        h(
          'footer',
          null,
          s.d.run
            ? h(
                'p',
                { class: 'cap' },
                `Cette mission remplacera ta partie en cours (${LEVELS[s.d.run.level - 1].name}, vague ${this.next(s.d.run)}).`
              )
            : null,
          B(
            'Lancer l’opération',
            s.d.run
              ? this.twice('Touche encore pour lancer', () => g.start(l, { diff: d, endless }))
              : this.click(() => g.start(l, { diff: d, endless })),
            'hot',
            'play'
          )
        )
      ),
      'full'
    );
  }
  research(back) {
    const s = this.g.save,
      L = TECH.map(t => {
        const r = s.d.tech[t.id] || 0,
          c = techCost(t, r);
        return h(
          'div',
          { class: 'tech' + (r >= t.max ? ' mx' : '') },
          icon(t.icon),
          h(
            'div',
            null,
            h('b', null, t.name),
            h('p', null, r ? t.desc(r) : t.per),
            h(
              'span',
              { class: 'pips' },
              Array.from({ length: t.max }, (_, i) => h('i', { class: i < r ? 'on' : '' }))
            )
          ),
          h(
            'button',
            {
              class: 'buy' + (c > s.free ? ' poor' : ''),
              type: 'button',
              disabled: r >= t.max || c > s.free,
              onclick: () => {
                if (s.buy(t)) {
                  this.g.audio.ui('upgrade', 0.6);
                  this.redraw(() => this.research(back));
                }
              }
            },
            r >= t.max ? 'Max' : [icon('star'), c]
          )
        );
      });
    this.show(
      'research',
      h(
        'div',
        { class: 'page' },
        this.bar('Recherche', back, h('span', { class: 'sc' }, icon('star'), h('b', null, s.free))),
        h(
          'div',
          { class: 'scroll' },
          h(
            'p',
            { class: 'lead' },
            `Dépense les étoiles gagnées en mission pour améliorer toute ton armée. Déjà investi : ${s.spent()} sur ${TECH_TOTAL}.`
          ),
          h('div', { class: 'techs' }, L),
          s.spent()
            ? h(
                'button',
                {
                  class: 'txt mid',
                  type: 'button',
                  onclick: this.click(() => {
                    s.refund();
                    this.research(back);
                  })
                },
                icon('retry'),
                'Tout réattribuer gratuitement'
              )
            : null
        )
      ),
      'full'
    );
  }
  codex(tab, back, sel) {
    const s = this.g.save,
      isT = tab === 't',
      isA = tab === 'a',
      L = isT ? [...TOWER_ORDER, ...TRAP_ORDER] : isA ? ABILITY_ORDER : Object.keys(ENEMIES),
      known = t => (isT ? s.hasTower(t) : isA ? s.hasAbility(t) : s.d.seen[t]),
      img = t => (isA ? h('span', { class: 'pic ib' }, icon(ABILITIES[t].icon)) : pic(tab, t, '')),
      name = t => (isT ? (TOWERS[t] || TRAPS[t]).short : isA ? ABILITIES[t].short : ENEMIES[t].name),
      need = t => (isT ? `Opération ${UNLOCKS[t]}` : isA ? `Opération ${ABILITIES[t].unlock}` : 'Inconnu');
    sel = sel && known(sel) ? sel : L.find(known) || null;
    let det = null;
    if (sel && isT) {
      const T = TOWERS[sel],
        X = TRAPS[sel];
      det = T
        ? [
            h('h3', null, T.name),
            h('p', null, T.desc),
            h(
              'div',
              { class: 'sts' },
              statRows(sel, towerStats(sel, 1), towerStats(sel, 3)).map(r =>
                h('div', { class: 'st' }, h('small', null, r[0]), h('b', null, r[1]), h('em', { class: 'up' }, (r[2] ?? '') + r[3]))
              )
            ),
            h('p', { class: 'cap' }, 'Niveau 1, puis niveau 3.'),
            h(
              'div',
              { class: 'brs ro' },
              ['A', 'B'].map(b => h('div', { class: 'br' }, h('b', null, T[b].name), h('p', null, T[b].desc), pic('t', vignette(sel, b))))
            )
          ]
        : [h('h3', null, X.name), h('p', null, X.desc)];
    } else if (sel && isA) {
      const A = ABILITIES[sel];
      det = [
        h('h3', null, A.name),
        h('p', null, A.desc),
        h(
          'div',
          { class: 'sts' },
          [
            ['Recharge', A.cd + ' s'],
            ['Zone', A.target ? dec(A.len ? A.len : A.r * 2) + ' cases' : 'Toute la carte']
          ].map(r => h('div', { class: 'st' }, h('small', null, r[0]), h('b', null, r[1])))
        ),
        h('p', { class: 'cap' }, A.target ? 'Touche le bouton, vise au doigt, relâche pour frapper.' : 'Agit dès que tu touches le bouton.')
      ];
    } else if (sel) {
      const E = ENEMIES[sel],
        w = Object.keys(MULT).sort((a, b) => MULT[b][E.cls] - MULT[a][E.cls]);
      det = [
        h('h3', null, E.name),
        h('p', null, E.desc),
        h(
          'div',
          { class: 'sts' },
          [
            ['Classe', CLS[E.cls]],
            ['Résistance', num(E.hp + (E.shield || 0))],
            ['Vitesse', ['Très lente', 'Lente', 'Moyenne', 'Rapide', 'Très rapide'][[0.35, 0.5, 0.7, 1.05].filter(v => E.speed > v).length]],
            ['Dégâts au QG', dec(E.leak, 1)]
          ].map(r => h('div', { class: 'st' }, h('small', null, r[0]), h('b', null, r[1])))
        ),
        h('p', { class: 'cap' }, `Craint surtout : ${DT[w[0]]}, ${DT[w[1]]}. Résiste à : ${DT[w[4]]}.`)
      ];
    }
    this.show(
      'codex',
      h(
        'div',
        { class: 'page' },
        this.bar('Encyclopédie', back),
        h(
          'nav',
          { class: 'tabs two' },
          [
            ['t', 'Défenses'],
            ['a', 'Frappes'],
            ['e', 'Ennemis']
          ].map(([k, n]) => h('button', { type: 'button', class: k === tab ? 'on' : '', onclick: this.click(() => this.codex(k, back)) }, n))
        ),
        det
          ? h('div', { class: 'det' }, img(sel), h('div', null, det))
          : h(
              'div',
              { class: 'det' },
              h(
                'p',
                null,
                isA
                  ? `La première frappe arrive à l’opération ${ABILITIES[ABILITY_ORDER[0]].unlock}.`
                  : 'Les ennemis rencontrés en mission apparaîtront ici.'
              )
            ),
        h(
          'div',
          { class: 'scroll' },
          h(
            'div',
            { class: 'grid' },
            L.map(t => {
              const k = known(t);
              return h(
                'button',
                {
                  type: 'button',
                  class: (t === sel ? 'on' : '') + (k ? '' : ' lk'),
                  disabled: !k,
                  onclick: this.click(() => this.redraw(() => this.codex(tab, back, t)))
                },
                img(t),
                h('small', null, k ? name(t) : need(t))
              );
            })
          )
        )
      ),
      'full'
    );
  }
  settings(back, note = '', volet = this.volet || 'ecran') {
    this.sure = null;
    this.volet = volet;
    const g = this.g,
      s = g.save,
      S = s.d.set,
      again = () => this.redraw(() => this.settings(back)),
      sw = (k, n, d) =>
        h(
          'button',
          {
            class: 'opt',
            type: 'button',
            role: 'switch',
            'aria-checked': S[k],
            onclick: () => {
              this.flip(k);
              again();
            }
          },
          h('span', null, h('b', null, n), d ? h('small', null, d) : null),
          h('i', { class: 'sw' + (S[k] ? ' on' : '') })
        );
    const V = {
      ecran: () => [
        h('h4', null, 'Orientation'),
        this.sens(again),
        h('p', { class: 'cap' }, 'Portrait et Paysage marchent même si la rotation de l’iPhone est verrouillée. Auto suit le téléphone.'),
        h('h4', null, 'Qualité'),
        this.seg(
          [
            ['auto', 'Auto'],
            ['basse', 'Basse'],
            ['moyenne', 'Moyenne'],
            ['haute', 'Haute']
          ],
          S.quality,
          k => {
            S.quality = k;
            g.autoQ = null; // Auto repart du meilleur réglage
            s.write();
            g.applySettings();
            again();
          }
        ),
        h(
          'p',
          { class: 'cap' },
          'Auto part du meilleur réglage et l’allège dès que l’image saccade. La densité des décors change à la prochaine carte.'
        ),
        sw('eco', 'Économie de batterie (30 images/s)', 'Le téléphone chauffe moins et tient plus longtemps'),
        h('h4', null, 'Image'),
        this.seg(
          [
            [false, 'Reportage'],
            [true, 'Vive']
          ],
          S.vivid,
          k => {
            this.flip('vivid', k);
            again();
          }
        ),
        h('p', { class: 'cap' }, 'Reportage : teintes naturelles, comme des images de guerre. Vive : couleurs plus franches.'),
        sw('perf', 'Afficher les performances', 'Cadence, finesse et version dans un coin : utile sur une capture')
      ],
      jeu: () => [
        h('h4', null, 'Son'),
        sw('sound', 'Effets sonores'),
        sw('loud', 'Son malgré le mode silencieux', 'Garde les bruitages même si le bouton silencieux est actif'),
        sw('music', 'Musique'),
        h('h4', null, 'Jeu'),
        sw('gore', 'Sang et démembrement', 'Les blessures dépendent de l’arme. Coupé : les soldats tombent sans sang'),
        sw('slowmo', 'Ralentis', 'Le temps se suspend un instant sur les coups énormes'),
        sw('auto', 'Vagues automatiques', 'La vague suivante part seule à la fin du compte à rebours'),
        sw('shake', 'Secousses de caméra'),
        sw(
          'all',
          'Tout ouvrir',
          'Toutes les cartes, armes et frappes, sans attendre la campagne' + (g.playing ? '. Pris en compte à la prochaine mission' : '')
        )
      ],
      aide: () => [
        h('h4', null, 'Commandes'),
        h(
          'dl',
          { class: 'cmd' },
          CMD.flatMap(([a, b]) => [h('dt', null, a), h('dd', null, b)])
        ),
        h('h4', null, 'Crédits'),
        h(
          'p',
          { class: 'cap' },
          'Textures : Zaisma LLC (PolyForm Shield 1.0.0), Poly Haven, ambientCG et TextureCan (CC0), ez-tree (MIT). Sons : extraits modifiés de The Free Firearm Sound Library, UFO: Alien Invasion, 0 A.D., Red Eclipse et d’autres (CC0, CC BY, CC BY-SA). Moteur : three.js et meshoptimizer (MIT). Polices : Barlow (OFL).'
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'txt',
            // Lu dans le jeu : un lien ferait quitter l'app de l'écran d'accueil, qui n'a pas de bouton retour
            onclick: async e => {
              const b = e.currentTarget;
              b.disabled = true;
              try {
                const r = await fetch('LICENCES.txt');
                if (!r.ok) throw new Error(r.status);
                const p = h('pre', { class: 'lic' }, await r.text());
                b.replaceWith(p);
              } catch {
                b.disabled = false;
                b.textContent = 'Lecture impossible, réessayer';
              }
            }
          },
          'Auteurs et licences'
        )
      ],
      svg: () => this.coffre(back, note)
    };
    this.show(
      'settings',
      h(
        'div',
        { class: 'page' },
        this.bar('Réglages', back),
        h(
          'nav',
          { class: 'tabs two' },
          VOLETS.map(([k, n]) =>
            h('button', { type: 'button', class: k === volet ? 'on' : '', onclick: this.click(() => this.settings(back, '', k)) }, n)
          )
        ),
        h('div', { class: 'scroll' }, V[volet](), this.version())
      ),
      'full'
    );
  }
  /** volet « Sauvegarde » : état, code à copier ou à restaurer, effacement */
  coffre(back, note) {
    const g = this.g,
      s = g.save,
      ta = h('textarea', {
        rows: 3,
        spellcheck: 'false',
        autocapitalize: 'off',
        'aria-label': 'Code de sauvegarde',
        placeholder: 'Colle ici un code de sauvegarde'
      }),
      msg = h('p', { class: 'cap', role: 'status' }, note);
    return [
      h('h4', null, 'Progression'),
      h(
        'p',
        { class: 'cap' },
        s.volatile && g.cloud.state !== 'ok'
          ? 'Ce navigateur refuse d’enregistrer la progression. Copie ton code avant de fermer.'
          : `Progression enregistrée ${g.cloud.state === 'ok' ? 'en ligne, retrouvée sur tous tes appareils' : 'sur cet appareil'}. ${plu(s.total(), 'étoile')}, ${short(s.d.stat.kills)} ennemis détruits.`
      ),
      ta,
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            class: 'txt',
            type: 'button',
            onclick: async () => {
              ta.value = s.export();
              ta.select();
              let ok = false;
              try {
                await navigator.clipboard.writeText(ta.value);
                ok = true;
              } catch {
                /* presse-papiers indisponible */
              }
              msg.textContent = ok ? 'Code copié.' : 'Code affiché : copie-le à la main.';
            }
          },
          'Obtenir mon code'
        ),
        h(
          'button',
          {
            class: 'txt',
            type: 'button',
            onclick: e => {
              const b = e.currentTarget,
                code = ta.value;
              let o;
              try {
                o = s.read(code);
              } catch {
                b.classList.remove('ask');
                b.textContent = 'Restaurer';
                msg.textContent = 'Ce code n’est pas valide.';
                return;
              }
              // rien n'est remplacé sans avoir dit ce qui le sera
              if ((s.total() || s.d.run) && this.sure !== code) {
                this.sure = code;
                b.classList.add('ask');
                b.textContent = 'Remplacer';
                msg.textContent = `Ce code contient ${plu(s.total(o), 'étoile')}. Il remplacera ta progression (${plu(s.total(), 'étoile')})${s.d.run ? ' et ta partie en cours' : ''}.`;
                return;
              }
              this.sure = null;
              s.import(code);
              if (g.playing) return g.dropGame();
              this.redraw(() => this.settings(back, 'Progression restaurée.'));
            }
          },
          'Restaurer'
        )
      ),
      msg,
      h(
        'button',
        {
          class: 'txt dz',
          type: 'button',
          onclick: this.twice('Touche encore pour tout effacer', () => {
            s.reset();
            if (g.playing) g.dropGame();
            else this.settings(back);
          })
        },
        'Effacer ma progression'
      )
    ];
  }
  /** menu de la roue crantée : les réglages qu'on change en jouant, tout de suite sous la main, puis les sorties */
  pause() {
    this.g.engine.dirty = true;
    const g = this.g,
      w = g.stage.world,
      S = g.save.d.set,
      T = (k, n, ic) =>
        h(
          'button',
          {
            class: 'tog' + (S[k] ? ' on' : ''),
            type: 'button',
            role: 'switch',
            'aria-checked': S[k],
            onclick: () => {
              this.flip(k);
              this.pause();
            }
          },
          icon(ic),
          h('span', null, n)
        );
    this.show(
      'pause',
      h(
        'div',
        { class: 'modal menuj' },
        h(
          'header',
          null,
          h(
            'div',
            null,
            h('h2', null, g.level.name),
            h('small', null, w.wave ? `Vague ${w.wave}${w.endless ? '' : ' sur ' + w.lastWave}` : 'Avant l’assaut')
          ),
          h('button', { class: 'btn', type: 'button', 'aria-label': 'Fermer le menu', onclick: this.click(() => g.closeMenu()) }, icon('close'))
        ),
        h(
          'div',
          { class: 'col' },
          B(
            g.was ? 'Retour à la pause' : 'Reprendre',
            this.click(() => g.closeMenu()),
            'hot',
            'play'
          ),
          h(
            'div',
            { class: 'togs' },
            T('sound', 'Sons', 'sound'),
            T('music', 'Musique', 'music'),
            T('eco', 'Éco, 30 i/s', 'pile'),
            T('vivid', 'Couleurs vives', 'soleil')
          ),
          this.sens(() => this.pause()),
          h('p', { class: 'cap' }, 'Même si la rotation de l’iPhone est verrouillée.')
        ),
        h(
          'div',
          { class: 'col' },
          h(
            'div',
            { class: 'sorties' },
            B(
              'Tous les réglages',
              this.click(() => this.settings(() => this.pause(), '', 'ecran')),
              '',
              'gear'
            ),
            B(
              'Encyclopédie',
              this.click(() => this.codex('t', () => this.pause())),
              '',
              'book'
            ),
            B(
              'Recommencer',
              this.twice('Touche encore', () => g.restart()),
              '',
              'retry'
            ),
            B(
              'Quitter',
              this.click(() => g.quit()),
              '',
              'home'
            )
          ),
          // avant la première tour, rien n'est enregistré : ne pas promettre une reprise
          w.wave || w.towers.length ? h('p', { class: 'cap' }, 'En quittant, tu reprendras au début de la vague en cours.') : null,
          this.version()
        )
      ),
      'veil'
    );
  }
  /** rapport de mission : résultat, pertes ennemies, tour la plus efficace, suite */
  end(r) {
    const g = this.g,
      l = g.level,
      nx = LEVELS[l.id],
      [men, veh, air] = r.loss || [r.kills, 0, 0],
      cells = L =>
        h(
          'div',
          { class: 'sts' },
          L.map(q => h('div', { class: 'st' }, h('small', null, q[0]), h('b', null, q[1])))
        );
    const mv = r.mvp
      ? h(
          'div',
          { class: 'mvp' },
          pic('t', r.mvp.pic, ''),
          h(
            'span',
            null,
            h('small', null, 'Meilleure tour'),
            h('b', null, r.mvp.name),
            h('small', null, `${short(r.mvp.dealt)} dégâts, ${plu(r.mvp.kills, 'éliminé')}`)
          )
        )
      : null;
    const go = f =>
      this.click(() => {
        g.leave();
        f();
      });
    this.show(
      'end',
      h(
        'div',
        { class: 'modal end ' + (r.won ? 'win' : 'ko') },
        h('small', { class: 'rap' }, `Rapport de mission : ${l.name}`),
        h('h2', null, r.final ? 'Campagne terminée' : r.won ? 'Position tenue' : r.endless ? `Vague ${r.wave} atteinte` : 'QG détruit'),
        r.won ? stars(r.stars, 'big3') : null,
        h(
          'p',
          { class: 'res2' },
          r.won
            ? r.life >= 1
              ? 'Défense parfaite, le QG est intact.'
              : r.stars === 3
                ? 'Défense presque parfaite.'
                : `QG à ${Math.floor(r.life * 100)} %. Garde 90 % pour la troisième étoile.`
            : r.endless
              ? r.record
                ? 'Nouveau record sur cette carte.'
                : `Ton record : vague ${r.best}.`
              : r.tip
        ),
        h('h4', null, 'Pertes ennemies'),
        cells([['Hommes', num(men)], ['Véhicules', num(veh)], ...(air ? [['Aéronefs', num(air)]] : [])]),
        cells([['Durée', r.time], ['Crédits gagnés', num(r.earned)], ...(r.salvo >= 12 ? [['Salve record', num(r.salvo) + ' tués']] : [])]),
        r.final
          ? h(
              'p',
              { class: 'fin' },
              `Les ${LEVELS.length} opérations sont gagnées : ${num(g.save.total())} étoiles, ${short(g.save.d.stat.kills)} ennemis détruits. ` +
                'Il te reste les difficultés Vétéran et Élite, et le mode sans fin sur chaque carte.'
            )
          : r.left
            ? h(
                'p',
                { class: 'fin' },
                `C’était la dernière opération. ${r.left > 1 ? `Il en reste ${r.left} à gagner` : 'Il en reste une à gagner'} pour terminer la campagne.`
              )
            : null,
        mv,
        r.unlocks.length
          ? h(
              'div',
              { class: 'unl' },
              h('small', null, 'Débloqué'),
              h(
                'div',
                { class: 'foes nw' },
                r.unlocks.map(u =>
                  h('span', null, u.pic ? pic('t', u.pic, '') : icon(u.icon), h('small', null, u.name.replace(/-(?=\d)/, '\u2060-\u2060')))
                )
              )
            )
          : null,
        r.won && nx
          ? B(
              'Opération suivante',
              go(() => this.brief(nx)),
              'hot',
              'next'
            )
          : null,
        B(
          r.won ? 'Rejouer' : 'Réessayer',
          this.click(() => g.restart()),
          r.won ? '' : 'hot',
          'retry'
        ),
        h(
          'div',
          { class: 'row' },
          h('button', { class: 'cta sm', type: 'button', onclick: go(() => this.campaign(l.theme)) }, icon('flag'), h('span', null, 'Campagne')),
          h(
            'button',
            { class: 'cta sm', type: 'button', onclick: go(() => this.research(() => this.campaign(l.theme))) },
            icon('flask'),
            h('span', null, 'Recherche'),
            g.save.free > 0 ? h('i', { class: 'dot' }, g.save.free) : null
          )
        )
      ),
      'veil'
    );
  }
  /** la vignette reste nette dans un cadre à la largeur de l'écran : agrandie à tout l'écran, elle ne serait qu'un flou */
  loading(l) {
    this.lb = h('i');
    this.show(
      'loading',
      h(
        'div',
        { class: 'load' },
        h('div', { class: 'vue' }, h('img', { src: `assets/ui/m_${l.id}.webp`, alt: '' })),
        h(
          'div',
          { class: 'txts' },
          h('small', null, `Opération ${l.id}, ${THEMES[l.theme].name}`),
          h('h2', null, l.name),
          h('p', { class: 'inf' }, `${TIMEN[l.time]}, ${l.waves} vagues`),
          h('span', { class: 'lbar' }, this.lb),
          h('p', null, TIPS[Math.floor(Math.random() * TIPS.length)])
        )
      ),
      'full'
    );
  }
  progress(a, b) {
    if (this.lb) this.lb.style.transform = `scaleX(${a / b})`;
    if (this.loadE && this.name === 'title') this.loadE.textContent = a < b ? `Déploiement ${Math.round((a / b) * 100)} %` : '';
  }
  error(msg, retry, { title = 'Chargement interrompu', label = 'Réessayer', menu = true } = {}) {
    this.show(
      'error',
      h(
        'div',
        { class: 'modal' },
        h('h2', null, title),
        h('p', null, msg),
        B(label, this.click(retry), 'hot', menu ? 'retry' : 'next'),
        menu
          ? B(
              'Menu principal',
              this.click(() => {
                this.g.leave();
                this.g.title();
              }),
              '',
              'home'
            )
          : null
      ),
      'veil'
    );
  }
}
