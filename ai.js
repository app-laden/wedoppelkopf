/* WeDoppelkopf – Copyright (C) 2026 app-laden – GPL-3.0-or-later, siehe LICENSE
   Computer-Gegner: Faustregeln (Stufe 1) und Monte-Carlo-Stichproben (Stufe 2–5).
   Die unbekannten Karten werden viele Male passend zu allem Gesehenen verteilt; jede Verteilung
   wird mit den Faustregeln zu Ende gespielt. Gespielt wird die Karte mit dem besten Durchschnitt.
   Läuft als Web Worker (new Worker('ai.js')) oder in Node (Tests). */
(function (root) {
  'use strict';
  const SUITS = 'cshd', RANKS = '9TJQKA';
  const RPTS = [0, 10, 2, 3, 4, 11];
  const PTS = new Int8Array(48);
  for (let i = 0; i < 48; i++) PTS[i] = RPTS[(i % 12) >> 1];
  const idOf = c => SUITS.indexOf(c[0]) * 12 + RANKS.indexOf(c[1]) * 2 + (+c[2]);
  const cardOf = i => SUITS[(i / 12) | 0] + RANKS[(i % 12) >> 1] + (i & 1);
  const KD = (s, r) => SUITS.indexOf(s) * 6 + RANKS.indexOf(r);   // Kartenart 0..23 (= id >> 1)
  const K_HT = KD('h', 'T'), K_CQ = KD('c', 'Q'), K_CJ = KD('c', 'J'), K_DA = KD('d', 'A'), K_D9 = KD('d', '9');
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let RNG = Math.random;
  let DBL = false;   // Hausregel: Re/Kontra verdoppeln
  const rint = n => (RNG() * n) | 0;

  // ---------- Tabellen je Spielart ----------
  const TABLES = {};
  function trumpKinds(type, schw, sup) {
    const QS = ['cQ', 'sQ', 'hQ', 'dQ'], JS = ['cJ', 'sJ', 'hJ', 'dJ'];
    let l;
    if (type === 'Q') l = QS; else if (type === 'J') l = JS; else if (type === 'F') l = [];
    else {
      const t = type === 'N' ? 'd' : type;
      l = ['hT', ...QS, ...JS, ...['A', 'T', 'K', '9'].map(r => t + r).filter(k => k !== 'hT')];
      if (type === 'N' && schw) l = ['dA', ...l.filter(k => k !== 'dA')];
      if (type === 'N' && sup) l = ['d9', ...l.filter(k => k !== 'd9')];
    }
    return l.map(k => KD(k[0], k[1]));
  }
  function tables(type, schw, sup) {
    const key = type + (schw ? '+' : '') + (sup ? '#' : '');
    if (TABLES[key]) return TABLES[key];
    const tl = trumpKinds(type, schw, sup);
    const eff = new Int8Array(48), pow = new Int16Array(48), cost = new Int8Array(48);
    for (let i = 0; i < 48; i++) {
      const k = i >> 1, ti = tl.indexOf(k);
      if (ti >= 0) { eff[i] = 4; pow[i] = 100 + tl.length - ti; cost[i] = Math.max(1, (tl.length - ti) * 2 - (tl.length > 8 ? 6 : 0)); }
      else { eff[i] = (i / 12) | 0; pow[i] = 10 - 'ATKQJ9'.indexOf(RANKS[k % 6]); cost[i] = RANKS[k % 6] === 'A' ? 3 : 0; }
    }
    if (type === 'N' || type === 'd') { cost[K_DA * 2] = cost[K_DA * 2 + 1] = 2; }
    return (TABLES[key] = { type, eff, pow, cost, ntr: tl.length });
  }
  function beats(a, b, T, d2, last) {
    const ea = T.eff[a], eb = T.eff[b];
    if (ea === eb) {
      const pa = T.pow[a], pb = T.pow[b];
      if (pa !== pb) return pa > pb;
      return d2 && !last && ea === 4 && (a >> 1) === K_HT;
    }
    return ea === 4;
  }
  function legalOf(H, trick, T) {
    if (!trick.length) return H.slice();
    const e = T.eff[trick[0]];
    const f = H.filter(c => T.eff[c] === e);
    return f.length ? f : H.slice();
  }

  // ---------- Abrechnung (wie engine.js, in Zahlen) ----------
  const THR = [0, 0, 90, 60, 30, 0];
  function scoreVal(rePts, reTr, koTr, rl, kl, solo, spRe, spKo) {
    const koPts = 240 - rePts, reA = rl >= 1, koA = kl >= 1;
    let reWin, koWin;
    if (rl >= 2) reWin = rl === 5 ? koTr === 0 : koPts < THR[rl];
    else if (kl >= 2) reWin = kl === 5 ? reTr > 0 : rePts >= THR[kl];
    else reWin = koA && !reA ? rePts >= 120 : rePts >= 121;
    if (kl >= 2) koWin = kl === 5 ? reTr === 0 : rePts < THR[kl];
    else if (rl >= 2) koWin = rl === 5 ? koTr > 0 : koPts >= THR[rl];
    else koWin = koA && !reA ? koPts >= 121 : koPts >= 120;
    let re = 0, ko = 0;
    if (reWin || koWin) {
      let w = 1;
      const lp = reWin ? koPts : rePts, ltr = reWin ? koTr : reTr;
      if (koWin && !solo) w++;
      if (lp < 90) w++; if (lp < 60) w++; if (lp < 30) w++; if (ltr === 0) w++;
      if (!DBL) { if (reA) w += 2; if (koA) w += 2; }
      if (rl >= 2) w += rl - 1; if (kl >= 2) w += kl - 1;
      if (reWin) re += w; else ko += w;
    }
    if (kl >= 2 && rePts >= 120) re++; if (kl >= 3 && rePts >= 90) re++; if (kl >= 4 && rePts >= 60) re++; if (kl >= 5 && rePts >= 30) re++;
    if (rl >= 2 && koPts >= 120) ko++; if (rl >= 3 && koPts >= 90) ko++; if (rl >= 4 && koPts >= 60) ko++; if (rl >= 5 && koPts >= 30) ko++;
    if (!solo) { re += spRe; ko += spKo; }
    return DBL ? (re - ko) * (reA ? 2 : 1) * (koA ? 2 : 1) : re - ko;
  }

  // ---------- Simulation ----------
  // st: {T,N,d2,sonder,kf,schw, hands[4], trick[], tseat[], turn, nT, team Int8Array(4) (1 = Re), solo, hz, played Uint8Array, led Int8Array(5), voidP Uint8Array(20), hist[]}
  function trickWin(st) {
    const last = st.nT === st.N - 1;
    let b = 0;
    for (let i = 1; i < st.trick.length; i++) if (beats(st.trick[i], st.trick[b], st.T, st.d2, last)) b = i;
    return b;
  }
  function step(st, id) {
    const s = st.turn, H = st.hands[s];
    const k = H.indexOf(id);
    if (k >= 0) { H[k] = H[H.length - 1]; H.pop(); }
    st.played[id] = 1;
    if (st.trick.length && st.T.eff[id] !== st.T.eff[st.trick[0]]) st.voidP[s * 5 + st.T.eff[st.trick[0]]] = 1;
    st.trick.push(id); st.tseat.push(s);
    if (st.trick.length < 4) { st.turn = (s + 1) & 3; return; }
    const bi = trickWin(st), w = st.tseat[bi];
    st.hist.push(st.trick[0], st.trick[1], st.trick[2], st.trick[3], st.tseat[0], st.tseat[1], st.tseat[2], st.tseat[3], w);
    st.led[st.T.eff[st.trick[0]]]++;
    if (st.hz && st.hz.open) {
      const le = st.T.eff[st.trick[0]];
      const fits = st.hz.mode === 'first' || (st.hz.mode === 'fehl' && le !== 4) || (st.hz.mode === 'trumpf' && le === 4);
      if (fits && w !== st.hz.decl) { st.team[w] = 1; st.hz.open = false; }
      else if (st.nT + 1 >= 3) { st.hz.open = false; st.solo = true; }
    }
    st.nT++;
    st.trick = []; st.tseat = []; st.turn = w;
  }
  // Ende: Wert aus Sicht von Platz me (Gewinn/Verlust in Spielpunkten, Solo ×3)
  function finalVal(st, me, rl, kl) {
    let rePts = 0, reTr = 0, spRe = 0, spKo = 0;
    const h = st.hist, team = st.team, nt = h.length / 9;
    for (let t = 0; t < nt; t++) {
      const o = t * 9, w = h[o + 8], wr = team[w];
      let p = PTS[h[o]] + PTS[h[o + 1]] + PTS[h[o + 2]] + PTS[h[o + 3]];
      if (wr) { rePts += p; reTr++; }
      if (st.sonder) {
        let sp = 0;
        if (p >= 40) sp++;
        for (let i = 0; i < 4; i++) {
          const c = h[o + i] >> 1, ps = h[o + 4 + i];
          if (c === K_DA && !st.schw && team[ps] !== wr) sp++;
          if (t === nt - 1 && c === K_CJ) {
            if (ps === w) sp++;
            else if (st.kf && team[ps] !== wr) sp++;
          }
        }
        if (wr) spRe += sp; else spKo += sp;
      }
    }
    const v = scoreVal(rePts, reTr, st.N - reTr, rl, kl, st.solo, spRe, spKo);
    return team[me] ? (st.solo ? 3 * v : v) : -v;
  }

  // ---------- Faustregeln (auch Spielweise in den Simulationen) ----------
  // tm[x]: 1 = Partner (oder ich), -1 = Gegner, 0 = unbekannt
  const MINE = new Uint8Array(48);
  function policy(st, s, tm) {
    const T = st.T, H = st.hands[s], trick = st.trick, n = trick.length;
    const L = legalOf(H, trick, T);
    if (L.length === 1) return L[0];
    const last = st.nT === st.N - 1, d2 = st.d2;
    MINE.fill(0); for (const c of H) MINE[c] = 1;
    const deck = st.deck;
    const outBeats = (c, ignoreRuff) => {   // kann eine fremde, noch nicht gespielte Karte c schlagen?
      for (const o of deck) if (!st.played[o] && !MINE[o] && beats(o, c, T, d2, last)) {
        if (ignoreRuff && T.eff[o] === 4 && T.eff[c] !== 4) continue;
        return true;
      }
      return false;
    };
    const after = [];
    for (let k = n + 1; k < 4; k++) after.push((s + k - n) & 3);
    const oppAfter = after.some(x => tm[x] !== 1);
    // sicher: kein Gegner danach kann diese Karte noch schlagen
    const safe = c => {
      if (!oppAfter) return true;
      const e = T.eff[c];
      if (e === 4) return !outBeats(c, false);
      if (after.some(x => tm[x] !== 1 && st.voidP[x * 5 + e]) || st.led[e] >= 1) return false;   // Gefahr: wird gestochen
      return !outBeats(c, true);
    };
    const isT = c => T.eff[c] === 4;
    const soloist = st.solo && st.team[s] === 1;
    const myRe = st.team[s] === 1;
    if (n === 0) {
      const trumps = L.filter(isT);
      let outTr = 0; for (const o of deck) if (!st.played[o] && !MINE[o] && T.eff[o] === 4) outTr++;
      if (trumps.length && outTr && (soloist || (myRe && trumps.length >= 5))) {
        let top = trumps[0]; for (const c of trumps) if (T.pow[c] > T.pow[top]) top = c;
        if (safe(top)) return top;
      }
      // Fehl-Ass in einer noch nicht gespielten Farbe
      let bestA = -1, bestN = 99;
      for (const c of L) {
        if (isT(c) || RANKS[(c >> 1) % 6] !== 'A') continue;
        const e = T.eff[c]; if (st.led[e]) continue;
        let cnt = 0; for (const x of H) if (T.eff[x] === e) cnt++;
        let fehlTotal = 0; for (const o of deck) if (T.eff[o] === e) fehlTotal++;
        if (cnt > fehlTotal / 2 - 1) continue;   // zu lang: wird gestochen
        if (cnt < bestN) { bestN = cnt; bestA = c; }
      }
      if (bestA >= 0) return bestA;
      if (trumps.length && (soloist || (myRe && trumps.length >= 4)) && outTr) {
        // kleinen Trumpf (kein Fuchs, keine Dulle)
        let lo = -1;
        for (const c of trumps) { const k = c >> 1; if (k === K_DA || k === K_HT) continue; if (lo < 0 || T.pow[c] + PTS[c] * 0.5 < T.pow[lo] + PTS[lo] * 0.5) lo = c; }
        if (lo >= 0) return lo;
      }
      // Fehl: kleine Karte aus der längsten Farbe (Zehn nicht blank ausspielen)
      let pick = -1, ps = 1e9;
      for (const c of L) {
        if (isT(c)) continue;
        const e = T.eff[c];
        let cnt = 0; for (const x of H) if (T.eff[x] === e) cnt++;
        const sc = PTS[c] * 2 - cnt * 3 + (st.led[e] ? 0 : 2);
        if (sc < ps) { ps = sc; pick = c; }
      }
      if (pick >= 0) return pick;
      let lo = L[0]; for (const c of L) if (T.cost[c] * 3 + PTS[c] < T.cost[lo] * 3 + PTS[lo]) lo = c;
      return lo;
    }
    // folgen
    let bi = 0;
    for (let i = 1; i < n; i++) if (beats(trick[i], trick[bi], T, d2, last)) bi = i;
    const best = trick[bi], cur = st.tseat[bi];
    let tp = 0; for (const c of trick) tp += PTS[c];
    const partnerWin = tm[cur] === 1;
    const W = L.filter(c => beats(c, best, T, d2, last));
    const dumpScore = c => PTS[c] * 2 + T.cost[c] + ((c >> 1) === K_DA && T.type !== 'F' ? 14 : 0);
    const dump = () => { let b = L[0]; for (const c of L) if (dumpScore(c) < dumpScore(b)) b = c; return b; };
    if (partnerWin) {
      // Partner liegt vorn: steht sein Stich, dann Punkte dazu („schmieren“)
      const holds = safe(best);
      if (holds) {
        let b = L[0], bs = -1e9;
        for (const c of L) { const sc = PTS[c] * 2 - T.cost[c] * 1.5; if (sc > bs) { bs = sc; b = c; } }
        return b;
      }
      const sw = W.filter(safe);
      if (sw.length && tp >= 10) { let b = sw[0]; for (const c of sw) if (T.cost[c] - PTS[c] * 0.3 < T.cost[b] - PTS[b] * 0.3) b = c; return b; }
      return dump();
    }
    if (W.length) {
      if (!oppAfter) { // letzter (oder nur noch Partner danach): billig stechen, Punkte mitnehmen
        let b = W[0], bs = -1e9;
        for (const c of W) { const sc = PTS[c] * 0.8 - T.cost[c] * 1.2; if (sc > bs) { bs = sc; b = c; } }
        return b;
      }
      const sw = W.filter(safe);
      if (sw.length && (tp >= 8 || n >= 2 || T.eff[trick[0]] !== 4)) {
        let b = sw[0]; for (const c of sw) if (T.cost[c] - PTS[c] * 0.3 < T.cost[b] - PTS[b] * 0.3) b = c; return b;
      }
      if (tp >= 14) {
        let b = W[0]; for (const c of W) if (T.pow[c] > T.pow[b]) b = c;
        if (T.eff[b] === 4 && (b >> 1) !== K_DA) return b;
      }
    }
    return dump();
  }

  // ---------- Wissen aufbereiten ----------
  function base(know) {
    const me = know.seat, game = know.game || { kind: 'normal', type: 'N' };
    const T = tables(game.type || 'N', know.schweine != null, know.superschweine != null);
    const deck = [];
    for (let i = 0; i < 48; i++) if (know.rules.nines || RANKS[(i >> 1) % 6] !== '9') deck.push(i);
    const played = new Uint8Array(48), led = new Int8Array(5), voidP = new Uint8Array(20);
    const hist = [];
    const playedBy = [[], [], [], []];
    for (const t of know.tricks) {
      const ids = t.cards.map(x => idOf(x.card)), seats = t.cards.map(x => x.seat);
      for (let i = 0; i < 4; i++) { played[ids[i]] = 1; playedBy[seats[i]].push(ids[i]); if (i && T.eff[ids[i]] !== T.eff[ids[0]]) voidP[seats[i] * 5 + T.eff[ids[0]]] = 1; }
      led[T.eff[ids[0]]]++;
      hist.push(...ids, ...seats, t.winner);
    }
    const trickIds = know.trick.map(x => idOf(x.card)), trickSeats = know.trick.map(x => x.seat);
    trickIds.forEach((id, i) => { played[id] = 1; playedBy[trickSeats[i]].push(id); if (i && T.eff[id] !== T.eff[trickIds[0]]) voidP[trickSeats[i] * 5 + T.eff[trickIds[0]]] = 1; });
    const hand = know.hand.map(idOf);
    const known = (know.known || [[], [], [], []]).map(a => a.map(idOf));
    const turn = know.trick.length ? (know.trick[know.trick.length - 1].seat + 1) & 3 : know.leader;
    return {
      know, me, game, T, deck, played, led, voidP, hist, playedBy, trickIds, trickSeats, hand, known, turn,
      nT: know.tricks.length, N: know.N, counts: know.counts.slice(), ann: know.ann,
      d2: know.rules.dulle2, sonder: know.rules.sonder, kf: know.rules.karlchenFang, schw: know.schweine != null
    };
  }
  // Teams aus Sicht von me, soweit sicher bekannt (für Faustregel-Spiel ohne Simulation)
  function knownTm(B) {
    const k = B.know, tm = new Int8Array(4);
    for (let x = 0; x < 4; x++) {
      if (x === B.me) tm[x] = 1;
      else if (k.myParty && k.pub[x]) tm[x] = (k.pub[x] === k.myParty) ? 1 : -1;
      else tm[x] = 0;
    }
    // Normalspiel: Re mit einer Kreuz-Dame kennt den Partner, wenn die andere gespielt wurde (über pub abgedeckt)
    return tm;
  }
  function mkSim(B, hands, team, solo, hz) {
    return {
      T: B.T, N: B.N, d2: B.d2, sonder: B.sonder, kf: B.kf, schw: B.schw, deck: B.deck,
      hands, trick: B.trickIds.slice(), tseat: B.trickSeats.slice(), turn: B.turn, nT: B.nT,
      team, solo, hz: hz ? { decl: hz.decl, mode: hz.mode, open: true } : null,
      played: B.played.slice(), led: B.led.slice(), voidP: B.voidP.slice(), hist: B.hist.slice()
    };
  }
  const TMBUF = new Int8Array(4);
  function rollout(st) {
    while (st.nT < st.N) {
      const s = st.turn;
      for (let x = 0; x < 4; x++) TMBUF[x] = x === s ? 1 : (st.hz && st.hz.open) ? -1 : (st.team[x] === st.team[s] ? 1 : -1);
      step(st, policy(st, s, TMBUF));
    }
  }

  // ---------- Verteilungen ziehen ----------
  function worldSetup(B) {
    // feste Bedingungen je Karte: welche Plätze dürfen sie haben?
    const k = B.know, me = B.me, kindG = B.game.kind;
    const allow = new Uint8Array(48);   // Bitmaske der Plätze
    const pool = [];
    const mineM = new Uint8Array(48); for (const c of B.hand) mineM[c] = 1;
    const fixed = [[], [], [], []];
    const fixedM = new Uint8Array(48);
    for (let s = 0; s < 4; s++) if (s !== me) for (const c of B.known[s]) if (!B.played[c] && !mineM[c]) { fixed[s].push(c); fixedM[c] = 1; }
    const mustQ = [false, false, false, false], noQ = [false, false, false, false];
    let qTo = -1, aTo = -1;
    if (kindG === 'normal') {
      for (let s = 0; s < 4; s++) {
        if (s === me) continue;
        const playedQ = B.playedBy[s].some(c => (c >> 1) === K_CQ);
        if (k.pub[s] === 're' && !playedQ) mustQ[s] = true;
        if (k.pub[s] === 'ko') noQ[s] = true;
      }
    }
    if (kindG === 'hochzeit' && B.game.decl !== me) qTo = B.game.decl;
    if (k.schweine != null && k.schweine !== me) aTo = k.schweine;
    const nTo = k.superschweine != null && k.superschweine !== me ? k.superschweine : -1;
    for (const c of B.deck) {
      if (B.played[c] || mineM[c] || fixedM[c]) continue;
      let m = 0;
      for (let s = 0; s < 4; s++) {
        if (s === me || B.counts[s] <= 0) continue;
        if (B.voidP[s * 5 + B.T.eff[c]]) continue;
        if ((c >> 1) === K_CQ && (noQ[s] || (qTo >= 0 && s !== qTo))) continue;
        if ((c >> 1) === K_DA && aTo >= 0 && s !== aTo) continue;
        if ((c >> 1) === K_D9 && nTo >= 0 && s !== nTo) continue;
        m |= 1 << s;
      }
      allow[c] = m;
      pool.push(c);
    }
    const need = B.counts.slice();
    need[me] = 0;
    for (let s = 0; s < 4; s++) need[s] -= fixed[s].length;
    return { allow, pool, fixed, need, mustQ };
  }
  function sampleDeal(B, W, relax) {
    const me = B.me;
    for (let tries = 0; tries < 30; tries++) {
      const hands = [[], [], [], []];
      hands[me] = B.hand.slice();
      for (let s = 0; s < 4; s++) if (s !== me) hands[s] = W.fixed[s].slice();
      const need = W.need.slice();
      const pool = W.pool.slice();
      // Kreuz-Damen für Spieler, die Re sein müssen, zuerst
      let ok = true;
      for (let s = 0; s < 4 && ok; s++) if (W.mustQ[s]) {
        const qs = pool.filter(c => (c >> 1) === K_CQ && (W.allow[c] & (1 << s)));
        if (!qs.length || need[s] <= 0) { ok = false; break; }
        const q = qs[rint(qs.length)];
        hands[s].push(q); need[s]--; pool.splice(pool.indexOf(q), 1);
      }
      if (!ok) { if (relax) break; continue; }
      // zufällige Reihenfolge, am stärksten eingeschränkte Karten zuerst
      for (let i = pool.length - 1; i > 0; i--) { const j = rint(i + 1); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
      const bits = m => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
      pool.sort((a, b) => bits(W.allow[a]) - bits(W.allow[b]));
      for (const c of pool) {
        const m = relax ? 15 & ~(1 << me) : W.allow[c];
        let tot = 0;
        for (let s = 0; s < 4; s++) if ((m >> s) & 1 && need[s] > 0) tot += need[s];
        if (!tot) { ok = false; break; }
        let r = rint(tot), pick = -1;
        for (let s = 0; s < 4; s++) if ((m >> s) & 1 && need[s] > 0) { r -= need[s]; if (r < 0) { pick = s; break; } }
        hands[pick].push(c); need[pick]--;
      }
      if (ok) return hands;
    }
    return relax ? null : sampleDeal(B, W, true);
  }
  // Teams einer Verteilung
  function teamsOf(B, hands) {
    const k = B.know, g = B.game, me = B.me, team = new Int8Array(4);
    let solo = !!g.solo, hz = null;
    if (g.kind === 'solo' || g.kind === 'stille') { team[g.decl] = 1; solo = true; }
    else if (g.kind === 'armut') { for (let s = 0; s < 4; s++) team[s] = k.pub[s] === 're' ? 1 : 0; }
    else if (g.kind === 'hochzeit') {
      team[g.decl] = 1;
      if (k.klaert) { if (k.partner != null) team[k.partner] = 1; else solo = true; }
      else hz = { decl: g.decl, mode: k.rules.hochzeit || 'first' };
    } else {
      // Normalspiel: Re hat (oder hatte) eine Kreuz-Dame
      let nre = 0;
      for (let s = 0; s < 4; s++) {
        const has = hands[s].some(c => (c >> 1) === K_CQ) || B.playedBy[s].some(c => (c >> 1) === K_CQ);
        if (has) { team[s] = 1; nre++; }
      }
      if (nre === 1) solo = true;    // stille Hochzeit
    }
    return { team, solo, hz };
  }
  // Stufe 5: Verteilungen nach dem Verhalten der anderen gewichten
  function plausible(B, hands, team) {
    const k = B.know, T = B.T;
    let w = 1;
    for (const a of k.annLog) {
      if (a.seat === B.me) continue;
      const s = a.seat;
      const orig = hands[s].concat(B.playedBy[s]);
      let tr = 0, hi = 0;
      for (const c of orig) if (T.eff[c] === 4) { tr++; if (T.pow[c] >= 100 + T.ntr - 4) hi++; }
      const need = a.level >= 2 ? 7 : 5;
      if (tr < need) w *= 0.35;
      if (a.level >= 2 && hi < 2) w *= 0.5;
    }
    // wer „gesund“ sagte, hatte kein klares Solo-Blatt (sehr grob: nicht 4+ Damen)
    if (B.nT === 0) for (let s = 0; s < 4; s++) if (s !== B.me && k.vbSaid[s] === 'Gesund') {
      const q = hands[s].filter(c => ((c >> 1) % 6) === 3).length;
      if (q >= 5) w *= 0.5;
    }
    return w;
  }
  function world(B, W, infer) {
    let bestH = null, bestW = -1;
    for (let a = 0; a < (infer ? 20 : 1); a++) {
      const hands = sampleDeal(B, W, false);
      if (!hands) return null;
      if (!infer) return hands;
      const tt = teamsOf(B, hands);
      const w = plausible(B, hands, tt.team);
      if (w >= 1 || RNG() < w) return hands;
      if (w > bestW) { bestW = w; bestH = hands; }
    }
    return bestH;
  }

  // ---------- Stufen ----------
  const LEVEL = {
    1: { time: 0 },
    2: { time: 150, minW: 6, maxW: 60 },
    3: { time: 600, minW: 10, maxW: 400, vbK: 150, vbTime: 900, ann: true },
    4: { time: 1400, minW: 16, maxW: 1200, vbK: 300, vbTime: 1600, ann: true },
    5: { time: 2400, minW: 20, maxW: 4000, vbK: 500, vbTime: 2400, ann: true, infer: false }
  };

  function dedupe(L) { const seen = new Set(), out = []; for (const c of L) if (!seen.has(c >> 1)) { seen.add(c >> 1); out.push(c); } return out; }

  function choosePlay(know, level) {
    const B = base(know);
    const me = B.me;
    const L = dedupe(legalOf(B.hand, B.trickIds, B.T));
    if (L.length === 1) return cardOf(L[0]);
    const LV = LEVEL[level] || LEVEL[3];
    if (!LV.time) {
      const hands = [[], [], [], []]; hands[me] = B.hand.slice();
      const team = new Int8Array(4); team[me] = know.myParty === 're' ? 1 : 0;
      const st = mkSim(B, hands, team, !!B.game.solo, null);
      return cardOf(policy(st, me, knownTm(B)));
    }
    const W = worldSetup(B);
    const t0 = now(), deadline = t0 + LV.time;
    const sum = new Float64Array(L.length);
    let n = 0;
    while (n < LV.maxW && (n < LV.minW || now() < deadline)) {
      const hands = world(B, W, LV.infer);
      if (!hands) break;
      const tt = teamsOf(B, hands);
      for (let i = 0; i < L.length; i++) {
        const st = mkSim(B, hands.map(h => h.slice()), tt.team.slice(), tt.solo, tt.hz);
        step(st, L[i]);
        rollout(st);
        sum[i] += finalVal(st, me, B.ann.re, B.ann.ko);
      }
      n++;
    }
    let bi = 0;
    for (let i = 1; i < L.length; i++) if (sum[i] > sum[bi]) bi = i;
    return cardOf(L[bi]);
  }

  // ---------- Ansagen ----------
  function handStrength(ids, T) {
    let tr = 0, hi = 0, aces = 0;
    for (const c of ids) {
      if (T.eff[c] === 4) { tr++; if (T.pow[c] >= 100 + T.ntr - 3) hi++; }
      else if (RANKS[(c >> 1) % 6] === 'A') aces++;
    }
    return { tr, hi, aces };
  }
  function decideAnn(know, level) {
    const B = base(know);
    const lvl = know.annLevel || 1;
    const LV = LEVEL[level] || LEVEL[3];
    if (!LV.ann) {
      if (lvl > 1) return { yes: false };
      const h = handStrength(B.hand, B.T);
      const N = B.N, factor = B.hand.length / N;
      if (B.game.solo && know.myParty === 're') return { yes: h.tr >= Math.round(9 * factor) && h.hi >= 2 };
      if (know.myParty === 're') return { yes: (h.tr >= 7 * factor && h.hi >= 2) || (h.tr >= 6 * factor && h.hi >= 3 && h.aces >= 1) };
      return { yes: h.tr >= 7 * factor && h.hi >= 3 };
    }
    const W = worldSetup(B);
    const deadline = now() + LV.time * 0.5;
    const me = B.me, party = know.myParty === 're' ? 're' : 'ko';
    const rl0 = B.ann.re, kl0 = B.ann.ko;
    const rl1 = party === 're' ? lvl : rl0, kl1 = party === 'ko' ? lvl : kl0;
    let n = 0, d = 0, dd = 0;
    while (n < (LV.maxW >> 1) && (n < LV.minW || now() < deadline)) {
      const hands = world(B, W, LV.infer);
      if (!hands) break;
      const tt = teamsOf(B, hands);
      const st = mkSim(B, hands, tt.team, tt.solo, tt.hz);
      rollout(st);
      const x = finalVal(st, me, rl1, kl1) - finalVal(st, me, rl0, kl0);
      d += x; dd += x * x; n++;
    }
    if (!n) return { yes: false };
    const mean = d / n;
    const margin = lvl === 1 ? 0.45 : 0.6;
    return { yes: mean > margin * (B.game.solo ? 3 : 1), ev: mean };
  }

  // ---------- Vorbehalt ----------
  // Blattwert für ein Solo: hohe Trümpfe zählen mehr, dazu Fehl-Asse und freie Farben.
  // Schwellen so gewählt, dass je Spielart nur etwa jedes 200. Blatt reicht (Stufe 1–2).
  function soloHeur(ids, type) {
    const T = tables(type, false);
    let sc = 0, aces = 0;
    const per = [0, 0, 0, 0];
    for (const c of ids) {
      if (T.eff[c] === 4) { const i = 100 + T.ntr - T.pow[c]; sc += Math.max(0.6, 3 - i * 0.25); }
      else { per[T.eff[c]]++; if (RANKS[(c >> 1) % 6] === 'A') { sc += 1; aces++; } }
    }
    for (let e = 0; e < 4; e++) { let ex = false; for (let i = 0; i < 48; i++) if (T.eff[i] === e) { ex = true; break; } if (ex && !per[e]) sc += 0.8; }
    sc *= 12 / ids.length;
    const need = type === 'F' ? 5.5 : (type === 'Q' || type === 'J') ? 15.5 : 20;
    const cand = type === 'F' ? 4 : (type === 'Q' || type === 'J') ? 11.5 : 16;
    return { ok: sc >= need && (type !== 'F' || aces >= 5), cand: sc >= cand, sc: sc - need };
  }
  function evalOption(know, opt, K, deadline) {
    // opt: {kind:'normal'|'solo'|'stille'|'hochzeit', type}
    const me = know.seat, mine = know.hand.map(idOf);
    const type = opt.type || 'N';
    const schwRule = !!know.rules.schweine;
    const deck = [];
    for (let i = 0; i < 48; i++) if (know.rules.nines || RANKS[(i >> 1) % 6] !== '9') deck.push(i);
    const mineM = new Uint8Array(48); for (const c of mine) mineM[c] = 1;
    const rest = deck.filter(c => !mineM[c]);
    const N = mine.length;
    let sum = 0, n = 0;
    while (n < K && (n < 6 || now() < deadline)) {
      for (let i = rest.length - 1; i > 0; i--) { const j = rint(i + 1); const t = rest[i]; rest[i] = rest[j]; rest[j] = t; }
      const hands = [[], [], [], []]; let p = 0;
      for (let s = 0; s < 4; s++) hands[s] = s === me ? mine.slice() : rest.slice(p, p += N);
      let schw = false;
      let sup = false;
      if (type === 'N' && schwRule) for (let s = 0; s < 4; s++) {
        if (hands[s].filter(c => (c >> 1) === K_DA).length === 2) schw = true;
        if (know.rules.superschweine && know.rules.nines && hands[s].filter(c => (c >> 1) === K_D9).length === 2) sup = true;
      }
      if (!schw) sup = false;   // Superschweine nur, wenn es Schweine gibt
      const T = tables(type, schw, sup);
      const team = new Int8Array(4);
      let solo = false, hz = null;
      if (opt.kind === 'solo' || opt.kind === 'stille') { team[me] = 1; solo = true; }
      else if (opt.kind === 'hochzeit') { team[me] = 1; hz = { decl: me, mode: know.rules.hochzeit || 'first' }; }
      else { let nr = 0; for (let s = 0; s < 4; s++) if (hands[s].some(c => (c >> 1) === K_CQ)) { team[s] = 1; nr++; } if (nr === 1) solo = true; }
      const lead = opt.kind === 'solo' && know.rules.solistAus ? me : know.vorhand;
      const st = {
        T, N, d2: know.rules.dulle2, sonder: know.rules.sonder, kf: know.rules.karlchenFang, schw, deck,
        hands, trick: [], tseat: [], turn: lead, nT: 0, team, solo, hz: hz ? { decl: hz.decl, mode: hz.mode, open: true } : null,
        played: new Uint8Array(48), led: new Int8Array(5), voidP: new Uint8Array(20), hist: []
      };
      rollout(st);
      sum += finalVal(st, me, 0, 0); n++;
    }
    return n ? sum / n : -9;
  }
  function decideVb(know, level) {
    const o = know.opts || {};
    const mine = know.hand.map(idOf);
    const LV = LEVEL[level] || LEVEL[3];
    // Schmeißen / Armut: schwache Blätter
    if (o.schmeissen) return { v: 'schmeissen' };
    const solos = ['Q', 'J', 'F', 'c', 's', 'h', 'd'].map(t => Object.assign({ t }, soloHeur(mine, t)));
    if (!LV.vbK) {
      const good = solos.filter(x => x.ok).sort((a, b) => b.sc - a.sc)[0];
      if (good) return { v: 'solo', solo: good.t };
      if (o.hochzeit) return { v: 'hochzeit' };
      if (o.armut) return { v: 'armut' };
      return { v: 'gesund' };
    }
    const deadline = now() + LV.vbTime;
    const per = LV.vbK;
    const base = o.hochzeit ? { kind: 'hochzeit' } : { kind: 'normal' };
    const evBase = evalOption(know, base, per, now() + LV.vbTime * 0.3);
    let best = { ev: evBase, r: o.hochzeit ? { v: 'hochzeit' } : { v: 'gesund' } };
    if (o.hochzeit) {
      const evSt = evalOption(know, { kind: 'stille', type: 'N' }, per, now() + LV.vbTime * 0.2);
      if (evSt > best.ev + 0.3) best = { ev: evSt, r: { v: 'gesund' } };
    }
    // nur aussichtsreiche Soli rechnen
    const cand = solos.filter(x => x.t !== 'd' || !o.hochzeit).sort((a, b) => b.sc - a.sc).filter(x => x.cand).slice(0, 3);
    for (const x of cand) {
      const rem = deadline - now();
      if (rem < 50) break;
      const ev = evalOption(know, { kind: 'solo', type: x.t }, per, now() + rem / 2);
      if (ev > best.ev + 0.6) best = { ev, r: { v: 'solo', solo: x.t } };
    }
    if (best.r.v === 'gesund' && o.armut && best.ev < 0.2) return { v: 'armut' };
    return best.r;
  }

  // ---------- Armut ----------
  function armGive(know) {
    const T = tables('N', false), mine = know.hand.map(idOf);
    const tr = mine.filter(c => T.eff[c] === 4);
    const rest = mine.filter(c => T.eff[c] !== 4).sort((a, b) => PTS[a] - PTS[b]);
    return { cards: tr.concat(rest).slice(0, 3).map(cardOf) };
  }
  function armTake(know) {
    const T = tables('N', false), mine = know.hand.map(idOf);
    const h = handStrength(mine, T);
    const f = mine.length / 12;
    return { yes: (h.tr >= 7 * f && h.hi >= 2) || (h.tr >= 6 * f && h.hi >= 3) };
  }
  function armRet(know) {
    const T = tables('N', false), mine = know.hand.map(idOf);
    const fehl = mine.filter(c => T.eff[c] !== 4);
    const cnt = e => fehl.filter(c => T.eff[c] === e).length;
    // kurze Farben zuerst abgeben (Fehlfarben frei machen), keine Asse wenn es sich vermeiden lässt
    fehl.sort((a, b) => (cnt(T.eff[a]) - cnt(T.eff[b])) || ((RANKS[(a >> 1) % 6] === 'A') - (RANKS[(b >> 1) % 6] === 'A')) || (PTS[a] - PTS[b]));
    let out = fehl.slice(0, 3);
    if (out.length < 3) {
      const tr = mine.filter(c => T.eff[c] === 4).sort((a, b) => T.pow[a] - T.pow[b]);
      out = out.concat(tr.slice(0, 3 - out.length));
    }
    return { cards: out.map(cardOf) };
  }

  function handle(msg) {
    const { kind, know, level } = msg;
    DBL = !!(know && know.rules && know.rules.annDouble);
    if (kind === 'play') return { card: choosePlay(know, level) };
    if (kind === 'ann') return decideAnn(know, level);
    if (kind === 'vb') return decideVb(know, level);
    if (kind === 'armgive') return armGive(know);
    if (kind === 'armtake') return armTake(know);
    if (kind === 'armret') return armRet(know);
    return {};
  }
  function setScale(f) { for (const k in LEVEL) { const L = LEVEL[k]; for (const p of ['time', 'vbTime']) if (L[p]) { L['_' + p] = L['_' + p] || L[p]; L[p] = Math.round(L['_' + p] * f); } } }
  function setRng(f) { RNG = f || Math.random; }
  const api = { setScale, setRng, handle, choosePlay, decideAnn, decideVb, policy, tables, idOf, cardOf, LEVEL, scoreVal };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (typeof WorkerGlobalScope !== 'undefined' && root instanceof WorkerGlobalScope) {
    root.onmessage = e => {
      const t0 = now();
      let res;
      try { res = handle(e.data); } catch (err) { res = { error: String(err && err.message || err) }; }
      root.postMessage({ id: e.data.id, res, ms: Math.round(now() - t0) });
    };
  } else root.DokoAI = api;
})(typeof self !== 'undefined' ? self : globalThis);
