/* WeDoppelkopf – Copyright (C) 2026 app-laden – GPL-3.0-or-later, siehe LICENSE */
/* Doppelkopf – Regelwerk (läuft auf dem Tisch-Handy, prüft jeden Zug) */
(function (root) {
  'use strict';
  // Karten: Farbe + Wert + Nummer des Doppels, z. B. 'cQ0', 'cQ1' (beide Kreuz-Damen)
  const SUITS = ['c', 's', 'h', 'd'];            // Kreuz, Pik, Herz, Karo
  const RANKS = ['9', 'T', 'J', 'Q', 'K', 'A'];
  const PTS = { A: 11, T: 10, K: 4, Q: 3, J: 2, 9: 0 };
  const SUITNAME = { c: 'Kreuz', s: 'Pik', h: 'Herz', d: 'Karo' };
  const RANKNAME = { 9: '9', T: '10', J: 'Bube', Q: 'Dame', K: 'König', A: 'Ass' };
  // Spielarten: 'N' Normalspiel (auch Hochzeit, Armut, stille Hochzeit), Soli:
  const SOLOS = ['Q', 'J', 'F', 'c', 's', 'h', 'd'];
  const SOLONAME = { Q: 'Damen-Solo', J: 'Buben-Solo', F: 'Fleischloser', c: 'Kreuz-Solo', s: 'Pik-Solo', h: 'Herz-Solo', d: 'Karo-Solo' };
  // Ansage-Stufen je Partei: 1 = Re bzw. Kontra, 2 = keine 90, 3 = keine 60, 4 = keine 30, 5 = schwarz
  const ANNTXT = ['', '', 'Keine 90', 'Keine 60', 'Keine 30', 'Schwarz'];
  const THR = [0, 0, 90, 60, 30, 0];

  const DEFAULT_RULES = {         // „Mit Hausregeln“
    nines: true,          // mit Neunen (48 Karten); aus: 40 Karten
    ansagen: true,        // Re/Kontra und Absagen
    annDouble: false,     // Re und Kontra verdoppeln den Spielwert (statt je +2)
    dulle2: true,         // zweite Herz-10 sticht die erste (außer im letzten Stich)
    schweine: true,       // beide Karo-Asse auf einer Hand = höchste Trümpfe
    superschweine: true,  // beide Karo-9 auf einer Hand = noch höher als Schweine (nur mit Neunen, nur wenn es Schweine gibt)
    armut: true,          // Armut (höchstens 3 Trümpfe)
    schmeissen: true,     // Schmeißen bei 5 Neunen oder 5 Königen
    schmeissenVorSolo: true, // an: Schmeißen beendet sofort, auch vor einem Solo; aus: ein Solo geht vor
    hochzeit: 'first',    // Klärungsstich: 'first' | 'fehl' | 'trumpf'
    solistAus: false,     // Solist spielt aus
    sonder: true,         // Sonderpunkte: Doppelkopf, Fuchs gefangen, Karlchen
    karlchenFang: true,   // Karlchen gefangen (Hausregel)
    bock: true,           // Bockrunden
    bock120: true,        // Auslöser 120:120
    bockSolo: true,       // Auslöser verlorenes Solo
    bockAnsage: false,    // Auslöser: angesagte Partei verliert
    bockLen: 4            // Spiele je Bockrunde
  };
  const OFFICIAL = Object.assign({}, DEFAULT_RULES, {
    nines: true, ansagen: true, annDouble: false, dulle2: false, schweine: false, superschweine: false, armut: false, schmeissen: false, schmeissenVorSolo: true,
    hochzeit: 'first', solistAus: false, sonder: true, karlchenFang: false, bock: false
  });

  // ---------- Grundlagen ----------
  const suit = c => c[0];
  const rank = c => c[1];
  const kind = c => c.slice(0, 2);
  const points = cards => cards.reduce((s, c) => s + PTS[rank(c)], 0);

  function newDeck(rules) {
    const d = [];
    for (const s of SUITS) for (const r of RANKS) {
      if (r === '9' && rules && rules.nines === false) continue;
      d.push(s + r + '0', s + r + '1');
    }
    return d;
  }
  function rnd(n) {
    if (root.crypto && root.crypto.getRandomValues) {
      const a = new Uint32Array(1); root.crypto.getRandomValues(a); return a[0] % n;
    }
    return Math.floor(Math.random() * n);
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }

  // ---------- Trumpf und Stärke je Spielart ----------
  const QS = ['cQ', 'sQ', 'hQ', 'dQ'], JS = ['cJ', 'sJ', 'hJ', 'dJ'];
  function trumpList(type, schw, sup) {   // hoch → niedrig
    if (type === 'Q') return QS.slice();
    if (type === 'J') return JS.slice();
    if (type === 'F') return [];
    const t = type === 'N' ? 'd' : type;
    let l = ['hT', ...QS, ...JS, ...['A', 'T', 'K', '9'].map(r => t + r).filter(k => k !== 'hT')];
    if (type === 'N' && schw) l = ['dA', ...l.filter(k => k !== 'dA')];
    if (type === 'N' && sup) l = ['d9', ...l.filter(k => k !== 'd9')];   // Superschweine über allem
    return l;
  }
  const FEHL = ['A', 'T', 'K', 'Q', 'J', '9'];
  const CTX = {};
  function ctx(type, schw, sup) {
    const key = (type || 'N') + (schw ? '+' : '') + (sup ? '#' : '');
    if (CTX[key]) return CTX[key];
    const tl = trumpList(type || 'N', schw, sup);
    const eff = {}, str = {};
    for (const s of SUITS) for (const r of RANKS) {
      const k = s + r, i = tl.indexOf(k);
      if (i >= 0) { eff[k] = 'T'; str[k] = 100 + tl.length - i; }
      else { eff[k] = s; str[k] = 10 - FEHL.indexOf(r); }
    }
    return (CTX[key] = { type: type || 'N', schw: !!schw, sup: !!sup, eff, str, trumps: tl });
  }
  const effOf = (c, cx) => cx.eff[kind(c)];
  const strOf = (c, cx) => cx.str[kind(c)];
  // gewinnt Karte a (später gespielt) gegen b (bisher höchste)?
  function beats(a, b, cx, dulle2, last) {
    const ea = effOf(a, cx), eb = effOf(b, cx);
    if (ea === eb) {
      const sa = strOf(a, cx), sb = strOf(b, cx);
      if (sa !== sb) return sa > sb;
      return !!(dulle2 && !last && kind(a) === 'hT' && ea === 'T');   // zweite Dulle
    }
    return ea === 'T';
  }
  function trickWinner(trick, cx, dulle2, last) { // trick: [{seat,card}]
    let best = trick[0];
    for (const t of trick.slice(1)) if (beats(t.card, best.card, cx, dulle2, last)) best = t;
    return best.seat;
  }
  function legalCards(hand, trick, cx) {
    if (!trick.length) return hand.slice();
    const led = effOf(trick[0].card, cx);
    const follow = hand.filter(c => effOf(c, cx) === led);
    return follow.length ? follow : hand.slice();
  }
  function sortHand(hand, type, order, schw, sup) {
    const cx = ctx(type || 'N', schw, sup);
    const so = Array.isArray(order) && order.length === 4 ? order : ['c', 's', 'h', 'd'];
    const key = c => {
      const e = effOf(c, cx);
      const g = e === 'T' ? 0 : 1 + so.indexOf(e);
      return g * 10000 + (999 - strOf(c, cx)) * 4 + +c[2];
    };
    return hand.slice().sort((a, b) => key(a) - key(b));
  }
  const trumpCount = (hand, type, schw) => { const cx = ctx(type || 'N', schw); return hand.filter(c => effOf(c, cx) === 'T').length; };
  const countKind = (hand, k) => hand.filter(c => kind(c) === k).length;

  // ---------- Partie ----------
  function newMatch(names, rules, firstDealer) {
    return {
      v: 1,
      names: names.slice(0, 4),
      rules: Object.assign({}, DEFAULT_RULES, rules || {}),
      dealer: ((firstDealer == null ? rnd(4) : firstDealer) + 3) % 4, // wird bei startGame erhöht
      gameNo: 0,
      history: [],
      totals: [0, 0, 0, 0],
      queue: [],          // je kommendes Spiel: Anzahl Bock (1 = Bock, 2 = Doppelbock …)
      g: null,
      seq: 0
    };
  }
  const handSize = rules => rules.nines === false ? 10 : 12;
  const vorhand = m => (m.dealer + 1) % 4;
  const ring = s => [s, (s + 1) % 4, (s + 2) % 4, (s + 3) % 4];

  function startGame(m) {
    if (m.repeatDealer) m.repeatDealer = false; // neu geben: gleicher Geber
    else m.dealer = (m.dealer + 1) % 4;
    m.gameNo++;
    const N = handSize(m.rules);
    const d = shuffle(newDeck(m.rules));
    const hands = [[], [], [], []];
    const order = ring(vorhand(m));
    let i = 0;
    for (const n of N === 12 ? [3, 3, 3, 3] : [3, 4, 3]) order.forEach(s => { for (let k = 0; k < n; k++) hands[s].push(d[i++]); });
    const V = vorhand(m);
    m.g = {
      phase: 'vorbehalt', N, hands, orig: hands.map(h => h.slice()),
      bock: m.queue[0] || 0,
      vb: { order, idx: 0, said: [null, null, null, null], choice: [null, null, null, null] },
      turn: V, game: null, re: [], schweine: null, superschweine: null, klaert: true, klaerTrick: 0, partner: null, arm: null,
      ann: { re: 0, ko: 0 }, annLog: [],
      trick: [], leader: V, tricks: [], won: [[], [], [], []], trickCount: [0, 0, 0, 0],
      lastTrick: null, acks: null, ready: [false, false, false, false], result: null
    };
    m.seq++;
    return m;
  }
  function err(msg) { return { error: msg }; }

  // Was darf der Spieler beim Vorbehalt anmelden?
  function vbOptions(m, seat) {
    const h = m.g.hands[seat], r = m.rules;
    return {
      hochzeit: countKind(h, 'cQ') === 2,
      armut: !!r.armut && trumpCount(h, 'N') <= 3,
      schmeissen: !!r.schmeissen && (h.filter(c => rank(c) === '9').length >= 5 || h.filter(c => rank(c) === 'K').length >= 5),
      solo: true
    };
  }

  // ---------- Aktionen ----------
  function act(m, seat, a) {
    const g = m.g;
    if (!g) return err('Kein Spiel');
    let r;
    switch (a.a) {
      case 'vb': r = actVb(m, seat, a); break;
      case 'armgive': r = actArmGive(m, seat, a.cards); break;
      case 'armtake': r = actArmTake(m, seat, true); break;
      case 'armno': r = actArmTake(m, seat, false); break;
      case 'armret': r = actArmRet(m, seat, a.cards); break;
      case 'ack': r = actAck(m, seat); break;
      case 'play': r = actPlay(m, seat, a.card); break;
      case 'ann': r = actAnn(m, seat); break;
      case 'ready': r = actReady(m, seat); break;
      default: r = err('Unbekannte Aktion');
    }
    if (!r || !r.error) m.seq++;
    return r || { ok: true };
  }

  function actVb(m, seat, a) {
    const g = m.g, vb = g.vb;
    if (g.phase !== 'vorbehalt') return err('Nicht möglich');
    if (g.turn !== seat) return err('Du bist nicht dran');
    const o = vbOptions(m, seat);
    const v = a.v;
    if (v === 'gesund') { vb.choice[seat] = { v }; vb.said[seat] = 'Gesund'; }
    else if (v === 'solo') {
      if (!SOLOS.includes(a.solo)) return err('Unbekanntes Solo');
      vb.choice[seat] = { v, solo: a.solo }; vb.said[seat] = 'Vorbehalt';
    } else if (v === 'schmeissen' && m.rules.schmeissenVorSolo !== false) {
      if (!o.schmeissen) return err('Das geht mit deinen Karten nicht');
      // Schmeißen geht vor allem (auch vor einem Solo): sofort neu geben
      m.history.push({ no: m.gameNo, dealer: m.dealer, text: m.names[seat] + ' schmeißt – neu geben', deltas: [0, 0, 0, 0], bock: g.bock, totals: m.totals.slice(), passed: true });
      m.repeatDealer = true; startGame(m); return { ok: true, redeal: true };
    } else if (['hochzeit', 'armut', 'schmeissen'].includes(v)) {
      if (!o[v]) return err('Das geht mit deinen Karten nicht');
      vb.choice[seat] = { v }; vb.said[seat] = 'Vorbehalt';
    } else return err('Ungültig');
    vb.idx++;
    if (vb.idx < 4) { g.turn = vb.order[vb.idx]; return { ok: true }; }
    return resolveVb(m);
  }
  function resolveVb(m) {
    const g = m.g, ord = g.vb.order, ch = g.vb.choice;
    const first = v => ord.find(s => ch[s] && ch[s].v === v);
    const so = first('solo');
    if (so != null) return setupGame(m, { kind: 'solo', type: ch[so].solo, decl: so });
    // Schmeißen ohne Vorrang: nur wenn niemand ein Solo spielt
    const sch = first('schmeissen');
    if (sch != null) {
      m.history.push({ no: m.gameNo, dealer: m.dealer, text: m.names[sch] + ' schmeißt – neu geben', deltas: [0, 0, 0, 0], bock: g.bock, totals: m.totals.slice(), passed: true });
      m.repeatDealer = true; startGame(m); return { ok: true, redeal: true };
    }
    const hz = first('hochzeit');
    if (hz != null) return setupGame(m, { kind: 'hochzeit', type: 'N', decl: hz });
    const ar = first('armut');
    if (ar != null) {
      g.phase = 'armut'; g.turn = ar;
      g.game = { kind: 'armut', type: 'N', decl: ar, solo: false };
      g.arm = { poor: ar, stage: 'give', order: [1, 2, 3].map(k => (ar + k) % 4), idx: 0, taker: null, gave: null, back: null, backTrumps: null, said: [null, null, null, null] };
      return { ok: true };
    }
    const both = [0, 1, 2, 3].find(s => countKind(g.hands[s], 'cQ') === 2);
    if (both != null) return setupGame(m, { kind: 'stille', type: 'N', decl: both });
    return setupGame(m, { kind: 'normal', type: 'N' });
  }
  function setupGame(m, o) {
    const g = m.g;
    g.game = { kind: o.kind, type: o.type, decl: o.decl == null ? null : o.decl, solo: o.kind === 'solo' || o.kind === 'stille' };
    if (o.kind === 'normal') g.re = [0, 1, 2, 3].filter(s => countKind(g.hands[s], 'cQ') > 0);
    else if (o.kind === 'armut') g.re = [o.decl, o.taker];
    else g.re = [o.decl];
    g.klaert = o.kind !== 'hochzeit';
    g.klaerTrick = 0;
    g.schweine = null; g.superschweine = null;
    if (m.rules.schweine && o.type === 'N') {
      const s = [0, 1, 2, 3].find(x => countKind(g.hands[x], 'dA') === 2);
      if (s != null) g.schweine = s;
      // Superschweine gibt es nur, wenn es auch Schweine gibt
      if (s != null && m.rules.superschweine && m.rules.nines !== false) {
        const u = [0, 1, 2, 3].find(x => countKind(g.hands[x], 'd9') === 2);
        if (u != null) g.superschweine = u;
      }
    }
    if (o.kind === 'solo' || o.kind === 'hochzeit' || o.kind === 'armut') {
      g.phase = 'announce'; g.turn = null;
      g.acks = [false, false, false, false];
      g.acks[o.decl] = true; if (o.kind === 'armut') g.acks[o.taker] = true;
    } else beginPlay(m);
    return { ok: true };
  }
  function beginPlay(m) {
    const g = m.g;
    const first = m.rules.solistAus && g.game.kind === 'solo' ? g.game.decl : vorhand(m);
    g.phase = 'play'; g.leader = first; g.turn = first; g.trick = [];
  }
  function actAck(m, seat) {
    const g = m.g;
    if (g.phase !== 'announce') return err('Nicht möglich');
    g.acks[seat] = true;
    if (g.acks.every(x => x)) beginPlay(m);
    return { ok: true };
  }
  // ---------- Armut ----------
  function actArmGive(m, seat, cards) {
    const g = m.g, A = g.arm;
    if (g.phase !== 'armut' || A.stage !== 'give' || seat !== A.poor) return err('Nicht möglich');
    const h = g.hands[seat];
    if (!Array.isArray(cards) || cards.length !== 3 || new Set(cards).size !== 3 || !cards.every(c => h.includes(c))) return err('Genau drei Karten wählen');
    const cx = ctx('N');
    const tr = h.filter(c => effOf(c, cx) === 'T');
    if (!tr.every(c => cards.includes(c))) return err('Alle Trümpfe müssen dabei sein');
    g.hands[seat] = h.filter(c => !cards.includes(c));
    A.gave = cards.slice(); A.stage = 'ask'; A.idx = 0; g.turn = A.order[0];
    return { ok: true };
  }
  function actArmTake(m, seat, yes) {
    const g = m.g, A = g.arm;
    if (g.phase !== 'armut' || A.stage !== 'ask' || g.turn !== seat) return err('Nicht möglich');
    if (yes) {
      A.taker = seat; A.said[seat] = 'Nehme mit';
      g.hands[seat] = g.hands[seat].concat(A.gave); A.stage = 'return'; g.turn = seat;
      return { ok: true };
    }
    A.said[seat] = 'Nein'; A.idx++;
    if (A.idx < 3) { g.turn = A.order[A.idx]; return { ok: true }; }
    m.history.push({ no: m.gameNo, dealer: m.dealer, text: 'Armut (' + m.names[A.poor] + '): niemand nimmt mit – neu geben', deltas: [0, 0, 0, 0], bock: g.bock, totals: m.totals.slice(), passed: true });
    m.repeatDealer = true; startGame(m);
    return { ok: true, redeal: true };
  }
  function actArmRet(m, seat, cards) {
    const g = m.g, A = g.arm;
    if (g.phase !== 'armut' || A.stage !== 'return' || seat !== A.taker) return err('Nicht möglich');
    const h = g.hands[seat];
    if (!Array.isArray(cards) || cards.length !== 3 || new Set(cards).size !== 3 || !cards.every(c => h.includes(c))) return err('Genau drei Karten wählen');
    g.hands[seat] = h.filter(c => !cards.includes(c));
    g.hands[A.poor] = g.hands[A.poor].concat(cards);
    A.back = cards.slice(); A.backTrumps = trumpCount(cards, 'N');
    A.stage = 'done';
    return setupGame(m, { kind: 'armut', type: 'N', decl: A.poor, taker: seat });
  }

  // ---------- Ansagen ----------
  function partyOf(m, s) { return m.g.re.includes(s) ? 're' : 'ko'; }
  // nächste erlaubte Ansage-Stufe für diesen Spieler (0 = keine)
  function canAnnounce(m, seat) {
    const g = m.g;
    if (!m.rules.ansagen || g.phase !== 'play' || !g.klaert) return 0;
    const p = partyOf(m, seat), o = p === 're' ? 'ko' : 're';
    const next = g.ann[p] + 1;
    if (next > 5) return 0;
    const have = g.hands[seat].length;
    const shift = g.game.kind === 'hochzeit' ? g.klaerTrick : 0;
    let need = g.N - next - shift;
    if (next === 1 && g.ann[o] >= 1) need = g.N - 2 - shift;      // Erwiderung: eine Karte später
    if (have < need || have === 0) return 0;
    // keine unsinnigen Absagen mehr, wenn das Ziel schon verfehlt ist
    if (next >= 2) {
      const oppPts = [0, 1, 2, 3].filter(s => partyOf(m, s) !== p).reduce((a, s) => a + points(g.won[s]), 0);
      const oppTr = [0, 1, 2, 3].filter(s => partyOf(m, s) !== p).reduce((a, s) => a + g.trickCount[s], 0);
      if (next === 5 ? oppTr > 0 : oppPts >= THR[next]) return 0;
    }
    return next;
  }
  function annName(party, level) { return level === 1 ? (party === 're' ? 'Re' : 'Kontra') : ANNTXT[level]; }
  function actAnn(m, seat) {
    const g = m.g;
    const lvl = canAnnounce(m, seat);
    if (!lvl) return err(m.rules.ansagen ? 'Ansage jetzt nicht mehr möglich' : 'Ansagen sind ausgeschaltet');
    const p = partyOf(m, seat);
    g.ann[p] = lvl;
    g.annLog.push({ seat, party: p, level: lvl, text: annName(p, lvl) });
    return { ok: true, text: annName(p, lvl) };
  }

  // ---------- Spielen ----------
  function cxOf(g) { return ctx(g.game ? g.game.type : 'N', g.schweine != null, g.superschweine != null); }
  function actPlay(m, seat, card) {
    const g = m.g;
    if (g.phase !== 'play') return err('Es wird nicht gespielt');
    if (g.turn !== seat) return err('Du bist nicht dran');
    const h = g.hands[seat];
    if (!h.includes(card)) return err('Karte nicht auf der Hand');
    const cx = cxOf(g);
    if (!legalCards(h, g.trick, cx).includes(card)) return err('Farbe bedienen!');
    g.hands[seat] = h.filter(c => c !== card);
    g.trick.push({ seat, card });
    if (g.trick.length < 4) { g.turn = (seat + 1) % 4; return { ok: true }; }
    const last = g.tricks.length + 1 === g.N;
    const w = trickWinner(g.trick, cx, m.rules.dulle2, last);
    const cards = g.trick.map(t => t.card);
    g.tricks.push({ cards: g.trick.slice(), winner: w });
    g.won[w].push(...cards); g.trickCount[w]++;
    g.lastTrick = { cards: g.trick.slice(), winner: w, n: g.tricks.length };
    // Hochzeit: Klärungsstich
    if (g.game.kind === 'hochzeit' && !g.klaert) {
      const led = effOf(g.trick[0].card, cx);
      const mode = m.rules.hochzeit || 'first';
      const fits = mode === 'first' || (mode === 'fehl' && led !== 'T') || (mode === 'trumpf' && led === 'T');
      if (fits && w !== g.game.decl) {
        g.partner = w; g.re = [g.game.decl, w]; g.klaert = true; g.klaerTrick = g.tricks.length;
        g.lastTrick.partner = w;
      } else if (g.tricks.length >= 3) {
        g.klaert = true; g.klaerTrick = 3; g.game.solo = true; g.game.alone = true;
        g.lastTrick.alone = true;
      }
    }
    g.trick = []; g.leader = w; g.turn = w;
    if (g.tricks.length === g.N) return finish(m);
    return { ok: true };
  }
  function actReady(m, seat) {
    const g = m.g;
    if (g.phase !== 'done') return err('Spiel läuft noch');
    g.ready[seat] = true;
    if (g.ready.every(x => x)) startGame(m);
    return { ok: true };
  }

  // ---------- Abrechnung (nach den Turnierregeln des DDV) ----------
  function gameName(game, names) {
    if (!game) return '';
    if (game.kind === 'solo') return SOLONAME[game.type];
    if (game.kind === 'stille') return 'Stille Hochzeit';
    if (game.kind === 'hochzeit') return game.alone ? 'Hochzeit (allein)' : 'Hochzeit';
    if (game.kind === 'armut') return 'Armut';
    return 'Normalspiel';
  }
  // Kernrechnung, auch für die Computer-Gegner (ai.js hat eine eigene Kopie in Zahlen)
  function score(o) {
    // o: {rePts, reTr, koTr, reAnn, koAnn, solo, specials:[{p:'re'|'ko', t}] }
    const rl = o.reAnn, kl = o.koAnn, rePts = o.rePts, koPts = 240 - o.rePts;
    const reA = rl >= 1, koA = kl >= 1;
    let reWin, koWin;
    if (rl >= 2) reWin = rl === 5 ? o.koTr === 0 : koPts < THR[rl];
    else if (kl >= 2) reWin = kl === 5 ? o.reTr > 0 : rePts >= THR[kl];
    else reWin = koA && !reA ? rePts >= 120 : rePts >= 121;
    if (kl >= 2) koWin = kl === 5 ? o.reTr === 0 : rePts < THR[kl];
    else if (rl >= 2) koWin = rl === 5 ? o.koTr > 0 : koPts >= THR[rl];
    else koWin = koA && !reA ? koPts >= 121 : koPts >= 120;
    const W = reWin ? 're' : koWin ? 'ko' : null;
    const items = [];
    const add = (p, n, t) => items.push({ p, n, t });
    if (W) {
      const lp = W === 're' ? koPts : rePts, ltr = W === 're' ? o.koTr : o.reTr;
      add(W, 1, 'Gewonnen');
      if (W === 'ko' && !o.solo) add('ko', 1, 'Gegen die Alten');
      if (lp < 90) add(W, 1, 'Unter 90');
      if (lp < 60) add(W, 1, 'Unter 60');
      if (lp < 30) add(W, 1, 'Unter 30');
      if (ltr === 0) add(W, 1, 'Schwarz');
      if (reA && !o.dbl) add(W, 2, 'Re angesagt');
      if (koA && !o.dbl) add(W, 2, 'Kontra angesagt');
      for (let l = 2; l <= rl; l++) add(W, 1, ANNTXT[l] + ' abgesagt (Re)');
      for (let l = 2; l <= kl; l++) add(W, 1, ANNTXT[l] + ' abgesagt (Kontra)');
    }
    for (const P of ['re', 'ko']) {
      const ol = P === 're' ? kl : rl, pp = P === 're' ? rePts : koPts;
      if (ol >= 2 && pp >= 120) add(P, 1, '120 gegen keine 90');
      if (ol >= 3 && pp >= 90) add(P, 1, '90 gegen keine 60');
      if (ol >= 4 && pp >= 60) add(P, 1, '60 gegen keine 30');
      if (ol >= 5 && pp >= 30) add(P, 1, '30 gegen schwarz');
    }
    for (const s of o.specials || []) add(s.p, 1, s.t);
    const reSum = items.filter(i => i.p === 're').reduce((a, i) => a + i.n, 0);
    const koSum = items.filter(i => i.p === 'ko').reduce((a, i) => a + i.n, 0);
    // Hausregel: Re und Kontra verdoppeln (jede Ansage ×2) statt je +2
    const annMult = o.dbl ? (reA ? 2 : 1) * (koA ? 2 : 1) : 1;
    if (o.dbl && reA) items.push({ p: W || 're', n: 0, t: 'Re angesagt ×2' });
    if (o.dbl && koA) items.push({ p: W || 'ko', n: 0, t: 'Kontra angesagt ×2' });
    return { winner: W, items, raw: reSum - koSum, annMult, value: (reSum - koSum) * annMult, rePts, koPts };
  }
  function calcResult(m) {
    const g = m.g, R = g.re, game = g.game, isRe = s => R.includes(s);
    const party = s => isRe(s) ? 're' : 'ko';
    const rePts = R.reduce((a, s) => a + points(g.won[s]), 0);
    const reTr = R.reduce((a, s) => a + g.trickCount[s], 0);
    const koTr = g.N - reTr;
    const specials = [];
    if (!game.solo && m.rules.sonder) {
      g.tricks.forEach((t, i) => {
        const wp = party(t.winner);
        if (points(t.cards.map(x => x.card)) >= 40) specials.push({ p: wp, t: 'Doppelkopf' });
        for (const x of t.cards) if (kind(x.card) === 'dA' && party(x.seat) !== wp && g.schweine == null) specials.push({ p: wp, t: 'Fuchs gefangen' });
        if (i === g.tricks.length - 1) {
          const win = t.cards.find(x => x.seat === t.winner);
          if (kind(win.card) === 'cJ') specials.push({ p: wp, t: 'Karlchen' });
          if (m.rules.karlchenFang) for (const x of t.cards) if (kind(x.card) === 'cJ' && party(x.seat) !== wp) specials.push({ p: wp, t: 'Karlchen gefangen' });
        }
      });
    }
    const sc = score({ rePts, reTr, koTr, reAnn: g.ann.re, koAnn: g.ann.ko, solo: game.solo, specials, dbl: !!m.rules.annDouble });
    const mult = Math.pow(2, g.bock || 0);
    const value = sc.value * mult;
    const deltas = [0, 0, 0, 0];
    if (game.solo) for (let s = 0; s < 4; s++) deltas[s] = isRe(s) ? 3 * value : -value;
    else for (let s = 0; s < 4; s++) deltas[s] = isRe(s) ? value : -value;
    const res = {
      kind: game.kind, type: game.type, solo: game.solo, alone: !!game.alone, decl: game.decl, re: R.slice(),
      rePts, koPts: 240 - rePts, reTr, koTr, winner: sc.winner, items: sc.items, base: sc.value, raw: sc.raw, annMult: sc.annMult, mult, value, deltas,
      ann: Object.assign({}, g.ann), gameName: gameName(game)
    };
    const trig = [];
    if (m.rules.bock) {
      if (m.rules.bock120 && rePts === 120) trig.push('120:120');
      if (m.rules.bockSolo && game.solo && sc.winner !== 're') trig.push('Solo verloren');
      if (m.rules.bockAnsage && ((g.ann.re >= 1 && sc.winner !== 're') || (g.ann.ko >= 1 && sc.winner !== 'ko'))) trig.push('Ansage verloren');
    }
    res.bockTriggers = trig;
    return res;
  }
  function finish(m) {
    const g = m.g;
    g.phase = 'done'; g.turn = null;
    const res = calcResult(m);
    res.bock = g.bock;
    for (let s = 0; s < 4; s++) m.totals[s] += res.deltas[s];
    if (m.queue.length) m.queue.shift();
    if (m.rules.bock) for (const t of res.bockTriggers) {
      const L = m.rules.bockLen || 4;
      for (let i = 0; i < L; i++) m.queue[i] = (m.queue[i] || 0) + 1;
    }
    g.result = res;
    const N = s => m.names[s];
    const W = res.winner === 're' ? 'Re' : res.winner === 'ko' ? 'Kontra' : 'Niemand';
    let text;
    if (res.solo) text = N(res.decl) + ': ' + res.gameName + (res.winner === 're' ? ' gewonnen' : ' verloren') + ' (' + res.rePts + ')';
    else text = (res.kind !== 'normal' ? res.gameName + ' · ' : '') + (res.winner ? W + ' gewinnt' : 'Keine Partei gewinnt') + ' (' + res.re.map(N).join(', ') + ': ' + res.rePts + ')';
    const annT = [];
    if (g.ann.re) annT.push(annName('re', g.ann.re >= 2 ? g.ann.re : 1));
    if (g.ann.ko) annT.push(annName('ko', g.ann.ko >= 2 ? g.ann.ko : 1));
    m.history.push({ no: m.gameNo, dealer: m.dealer, text, deltas: res.deltas.slice(), bock: g.bock, ann: annT.join(', '), totals: m.totals.slice(), trig: res.bockTriggers.slice(), solo: res.solo });
    return { ok: true, finished: true };
  }

  // ---------- Öffentliches Wissen über die Parteien ----------
  // Nur sichere Schlüsse: Kreuz-Dame gespielt = Re, Ansage verrät die Partei, Sonderspiele sind bekannt.
  function publicParty(m) {
    const g = m.g, k = g.game ? g.game.kind : null;
    const p = [null, null, null, null];
    if (!g.game || g.phase === 'vorbehalt' || g.phase === 'armut') return p;
    if (k === 'solo' || k === 'armut' || (k === 'hochzeit' && g.klaert)) {
      for (let s = 0; s < 4; s++) p[s] = g.re.includes(s) ? 're' : 'ko';
      return p;
    }
    if (k === 'hochzeit') { p[g.game.decl] = 're'; return p; }
    // Normalspiel oder stille Hochzeit (sieht für die anderen aus wie ein Normalspiel)
    const cq = [];
    for (const t of g.tricks.map(t => t.cards).concat([g.trick])) for (const x of t) if (kind(x.card) === 'cQ') { p[x.seat] = 're'; cq.push(x.seat); }
    for (const a of g.annLog) p[a.seat] = a.party;
    const reK = [0, 1, 2, 3].filter(s => p[s] === 're');
    if (reK.length >= 2 || (cq.length === 2 && cq[0] === cq[1])) for (let s = 0; s < 4; s++) if (!p[s]) p[s] = 'ko';
    const koK = [0, 1, 2, 3].filter(s => p[s] === 'ko');
    if (koK.length === 3) for (let s = 0; s < 4; s++) if (!p[s]) p[s] = 're';
    return p;
  }
  // eigene Partei, soweit der Spieler sie kennt
  function myParty(m, seat) {
    const g = m.g;
    if (!g.game || g.phase === 'vorbehalt' || g.phase === 'armut') return null;
    if (g.game.kind === 'hochzeit' && !g.klaert && seat !== g.game.decl) return null;
    return g.re.includes(seat) ? 're' : 'ko';
  }

  // ---------- Ansicht für einen Platz ----------
  function view(m, seat) {
    const g = m.g;
    const v = {
      seat, seq: m.seq, names: m.names, rules: m.rules, dealer: m.dealer, vorhand: vorhand(m), gameNo: m.gameNo,
      totals: m.totals, history: m.history, queue: m.queue.slice(0, 12)
    };
    if (!g) return v;
    // Die stille Hochzeit sieht für die anderen bis zum Schluss wie ein Normalspiel aus
    let game = g.game ? Object.assign({}, g.game) : null;
    if (game && game.kind === 'stille' && seat !== game.decl && g.phase !== 'done') game = { kind: 'normal', type: 'N', decl: null, solo: false };
    const type = game ? game.type : 'N';
    const cx = cxOf(g);
    Object.assign(v, {
      phase: g.phase, bock: g.bock, N: g.N,
      hand: sortHand(g.hands[seat], type, null, g.schweine != null, g.superschweine != null),
      counts: g.hands.map(h => h.length),
      vb: { said: g.vb.said, idx: g.vb.idx, order: g.vb.order },
      game, gameName: gameName(game), schweine: g.schweine, superschweine: g.superschweine, klaert: g.klaert, partner: g.partner,
      trick: g.trick, turn: g.turn, leader: g.leader,
      lastTrick: g.lastTrick, trickCount: g.trickCount, tricksPlayed: g.tricks.length,
      ann: g.ann, annLog: g.annLog, acks: g.acks, ready: g.ready,
      pub: publicParty(m), myParty: myParty(m, seat)
    });
    if (g.phase === 'vorbehalt' && g.turn === seat) v.vbOpts = vbOptions(m, seat);
    if (g.phase === 'vorbehalt' && g.vb.choice[seat]) v.myVb = g.vb.choice[seat];
    if (g.arm) {
      const A = g.arm;
      v.arm = { poor: A.poor, stage: A.stage, taker: A.taker, idx: A.idx, order: A.order, said: A.said, backTrumps: A.backTrumps, gaveTrumps: A.gave ? trumpCount(A.gave, 'N') : null };
      if (seat === A.taker && A.gave) v.arm.got = A.gave.slice();
      if (seat === A.poor && A.back) v.arm.got = A.back.slice();
      if (seat === A.poor && A.gave) v.arm.gave = A.gave.slice();
    }
    if (g.phase === 'play' && g.turn === seat) v.legal = legalCards(g.hands[seat], g.trick, cx);
    if (g.phase === 'play') {
      v.canAnn = canAnnounce(m, seat);
      if (v.canAnn) v.annText = annName(partyOf(m, seat), v.canAnn);
    }
    if (g.phase === 'done') {
      v.result = g.result;
      v.game = Object.assign({}, g.game);
      v.gameName = gameName(g.game);
      v.won = g.won.map(w => points(w));
      v.allTricks = g.tricks.map(t => ({ cards: t.cards.slice(), winner: t.winner }));
      v.pub = [0, 1, 2, 3].map(s => g.re.includes(s) ? 're' : 'ko');
    }
    return v;
  }

  // ---------- Notfall-Zug (falls der Rechenkern nichts liefert) ----------
  function botAction(m, seat) {
    const g = m.g; if (!g) return null;
    const hand = g.hands[seat];
    if (g.phase === 'done') return g.ready[seat] ? null : { a: 'ready' };
    if (g.phase === 'announce') return g.acks[seat] ? null : { a: 'ack' };
    if (g.phase === 'vorbehalt') {
      if (g.turn !== seat) return null;
      return vbOptions(m, seat).hochzeit ? { a: 'vb', v: 'hochzeit' } : { a: 'vb', v: 'gesund' };
    }
    if (g.phase === 'armut') {
      const A = g.arm;
      if (A.stage === 'give' && seat === A.poor) {
        const cx = ctx('N');
        const tr = hand.filter(c => effOf(c, cx) === 'T');
        const rest = hand.filter(c => !tr.includes(c)).sort((a, b) => PTS[rank(a)] - PTS[rank(b)]);
        return { a: 'armgive', cards: tr.concat(rest).slice(0, 3) };
      }
      if (A.stage === 'ask' && g.turn === seat) return { a: 'armno' };
      if (A.stage === 'return' && seat === A.taker) {
        const cx = ctx('N');
        const f = hand.filter(c => effOf(c, cx) !== 'T').sort((a, b) => PTS[rank(a)] - PTS[rank(b)]);
        const t = hand.filter(c => effOf(c, cx) === 'T').sort((a, b) => strOf(a, cx) - strOf(b, cx));
        return { a: 'armret', cards: f.concat(t).slice(0, 3) };
      }
      return null;
    }
    if (g.phase === 'play' && g.turn === seat) {
      const legal = legalCards(hand, g.trick, cxOf(g));
      return { a: 'play', card: legal.slice().sort((a, b) => PTS[rank(a)] - PTS[rank(b)])[0] };
    }
    return null;
  }

  // ---------- Computer-Gegner: Entscheidungen kommen aus ai.js ----------
  // Ohne Schummeln: nur das, was der Spieler auf seinem Platz wissen kann.
  function aiKnow(m, seat) {
    const g = m.g;
    const vw = view(m, seat);
    const know = {
      seat, hand: g.hands[seat].slice(), N: g.N, dealer: m.dealer, vorhand: vorhand(m),
      game: vw.game, schweine: g.schweine, superschweine: g.superschweine, klaert: g.klaert, partner: g.partner,
      myParty: vw.myParty, pub: vw.pub,
      tricks: g.tricks.map(t => ({ cards: t.cards.slice(), winner: t.winner })), trick: g.trick.slice(), leader: g.leader,
      counts: g.hands.map(h => h.length), ann: Object.assign({}, g.ann), annLog: g.annLog.slice(),
      vbSaid: g.vb.said.slice(), bock: g.bock,
      rules: { annDouble: !!m.rules.annDouble, schweine: !!m.rules.schweine, superschweine: !!m.rules.superschweine, dulle2: !!m.rules.dulle2, sonder: !!m.rules.sonder, karlchenFang: !!m.rules.karlchenFang, nines: m.rules.nines !== false, solistAus: !!m.rules.solistAus, armut: !!m.rules.armut, hochzeit: m.rules.hochzeit || 'first' },
      known: [[], [], [], []]
    };
    // Armut: die getauschten Karten kennen die beiden Beteiligten
    const A = g.arm;
    if (A && A.stage === 'done') {
      const played = new Set(g.tricks.flatMap(t => t.cards.map(x => x.card)).concat(g.trick.map(x => x.card)));
      if (seat === A.taker) know.known[A.poor] = A.back.filter(c => !played.has(c));
      if (seat === A.poor) know.known[A.taker] = A.gave.filter(c => !A.back.includes(c) && !played.has(c));
    }
    // stille Hochzeit / Hochzeit: der Spieler mit beiden Kreuz-Damen weiß es selbst
    return know;
  }
  // Liefert {act} (sofort ausführbar) oder {ask:{kind,know}} (Rechenauftrag an ai.js).
  function aiStep(m, seat, level, cache) {
    const g = m.g; if (!g) return null;
    const base = botAction(m, seat);
    if (!base) return null;
    if (g.phase === 'done' || g.phase === 'announce') return { act: base };
    if (cache.gameNo !== m.gameNo) { for (const k in cache) delete cache[k]; cache.gameNo = m.gameNo; }
    const K = () => Object.assign(aiKnow(m, seat), { opts: g.phase === 'vorbehalt' ? vbOptions(m, seat) : null, arm: g.arm ? { poor: g.arm.poor, stage: g.arm.stage, gave: seat === g.arm.taker || seat === g.arm.poor ? g.arm.gave : null } : null });
    if (g.phase === 'vorbehalt') {
      if (cache.vb == null) return { ask: { kind: 'vb', know: K() } };
      const r = cache.vb, o = vbOptions(m, seat);
      if (r.v === 'solo' && SOLOS.includes(r.solo)) return { act: { a: 'vb', v: 'solo', solo: r.solo } };
      if (r.v && r.v !== 'solo' && (r.v === 'gesund' || o[r.v])) return { act: { a: 'vb', v: r.v } };
      return { act: base };
    }
    if (g.phase === 'armut') {
      const A = g.arm;
      if (A.stage === 'give') {
        if (cache.give == null) return { ask: { kind: 'armgive', know: K() } };
        return { act: cache.give && cache.give.length === 3 ? { a: 'armgive', cards: cache.give } : base };
      }
      if (A.stage === 'ask') {
        if (cache.take == null) return { ask: { kind: 'armtake', know: K() } };
        return { act: { a: cache.take ? 'armtake' : 'armno' } };
      }
      if (A.stage === 'return') {
        if (cache.ret == null) return { ask: { kind: 'armret', know: K() } };
        return { act: cache.ret && cache.ret.length === 3 ? { a: 'armret', cards: cache.ret } : base };
      }
    }
    if (g.phase === 'play' && g.turn === seat) {
      const lvl = canAnnounce(m, seat);
      const key = g.hands[seat].length + ':' + lvl;
      if (lvl && cache.annKey !== key) {
        if (cache.annRes == null) return { ask: { kind: 'ann', know: Object.assign(K(), { annLevel: lvl }) } };
        const yes = cache.annRes; cache.annRes = null; cache.annKey = key;
        if (yes) return { act: { a: 'ann' } };
      }
      return { ask: { kind: 'play', know: K() } };
    }
    return { act: base };
  }
  function aiStore(cache, kind, res) {
    if (kind === 'vb') cache.vb = res || { v: 'gesund' };
    else if (kind === 'armgive') cache.give = (res && res.cards) || [];
    else if (kind === 'armtake') cache.take = !!(res && res.yes);
    else if (kind === 'armret') cache.ret = (res && res.cards) || [];
    else if (kind === 'ann') cache.annRes = !!(res && res.yes);
  }

  const api = {
    botAction, aiStep, aiStore, aiKnow,
    SUITS, RANKS, PTS, SUITNAME, RANKNAME, SOLOS, SOLONAME, ANNTXT, DEFAULT_RULES, OFFICIAL,
    suit, rank, kind, points, newDeck, shuffle, ctx, effOf, strOf, beats, trickWinner, legalCards, sortHand, trumpCount, countKind,
    newMatch, startGame, act, view, gameName, annName, canAnnounce, vbOptions, publicParty, score, handSize
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Doko = api;
})(typeof window !== 'undefined' ? window : globalThis);
