/* WeDoppelkopf – Copyright (C) 2026 app-laden
   Freie Software unter der GNU General Public License, Version 3 oder später (siehe LICENSE). Ohne jede Gewähr. */
/* Doppelkopf – Oberfläche und Spielablauf zwischen den Handys */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const TEST = /[?&]test=1/.test(location.search);
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('doko-' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('doko-' + k, JSON.stringify(v)); } catch (e) { } },
    del(k) { try { localStorage.removeItem('doko-' + k); } catch (e) { } }
  };
  const SS = TEST ? {
    get(k, d) { try { const v = sessionStorage.getItem('doko-' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { sessionStorage.setItem('doko-' + k, JSON.stringify(v)); } catch (e) { } },
    del(k) { try { sessionStorage.removeItem('doko-' + k); } catch (e) { } }
  } : LS;

  const me = { id: SS.get('id', null), name: SS.get('name', '') };
  if (!me.id) { me.id = Net.randCode(10); SS.set('id', me.id); }
  const prefs = Object.assign({ four: false, order: ['c', 's', 'h', 'd'], resort: true, oneTap: false, vibrate: true, conn: 'internet', size: 0, botLevel: 3, showParty: false }, LS.get('prefs', {}));
  if (!prefs.v3) { prefs.four = false; prefs.v3 = 1; try { localStorage.setItem('doko-prefs', JSON.stringify(prefs)); } catch (e) { } }
  if (!Array.isArray(prefs.order) || prefs.order.length !== 4) prefs.order = prefs.order === 'alt' ? ['c', 'h', 's', 'd'] : ['c', 's', 'h', 'd'];
  Cards.setFour(prefs.four);
  const savePrefs = () => LS.set('prefs', prefs);

  const A = { screen: 'start', role: null, view: null, lobby: null };
  const BOTNAMES = ['Lisa (PC)', 'Max (PC)', 'Tom (PC)'];
  let H = null;  // Tisch (Host)
  let C = null;  // Mitspieler (Client)

  // ---------- kleine Helfer ----------
  let toastT;
  function toast(msg, ms) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms || 2600);
  }
  function vibrate(ms) { if (prefs.vibrate && navigator.vibrate) try { navigator.vibrate(ms); } catch (e) { } }
  const initial = n => (String(n || '?').trim()[0] || '?').toUpperCase();
  const signed = n => (n > 0 ? '+' : '') + n;
  const cls = n => n > 0 ? 'pos' : n < 0 ? 'neg' : '';
  function mini(cards) { return '<span class="mini">' + cards.map(c => `<img src="${Cards.faceUrl(c)}" alt="">`).join('') + '</span>'; }

  // ---------- Overlay ----------
  function sheet(title, body, onOpen) {
    const ov = $('#ov');
    ov.innerHTML = `<div class="sheet"><div class="sh"><h2>${esc(title)}</h2><button class="iconbtn" data-close>✕</button></div><div class="sb">${body}</div></div>`;
    ov.classList.add('on');
    ov.onclick = e => { if (e.target === ov || e.target.closest('[data-close]')) closeSheet(); };
    if (onOpen) onOpen($('.sb', ov));
  }
  function closeSheet() { const ov = $('#ov'); ov.classList.remove('on'); ov.innerHTML = ''; if (ov._onclose) { const f = ov._onclose; ov._onclose = null; f(); } }

  // ======================================================================
  //  TISCH (Host)
  // ======================================================================
  function hostCreate(mode, resume) {
    H = {
      mode, code: resume ? resume.code : null, peer: null, status: '',
      players: resume ? resume.players.map(p => Object.assign({}, p, { local: p.id === me.id, online: p.id === me.id || !!p.bot, link: null })) : [{ id: me.id, name: me.name, local: true, online: true }],
      seats: resume ? resume.seats : null,
      match: resume ? resume.match : null,
      rules: Object.assign({}, Doko.DEFAULT_RULES, LS.get('rules', {})),
      firstDealer: 'random', pair: null
    };
    if (resume && resume.rules) H.rules = resume.rules;
    A.role = 'host'; C = null;
    if (mode === 'demo') {
      H.code = 'DEMO';
      H.players.push(...BOTNAMES.map((n, i) => ({ id: 'bot' + (i + 1), name: n, bot: true, online: true, level: prefs.botLevel || 3 })));
      hostStartMatch();
      return;
    }
    if (mode === 'test') { H.code = 'TEST'; H.peer = Net.testHost({ onLink: hostOnLink }); }
    else if (mode === 'internet') hostOpenPeer(H.code || Net.randCode());
    A.screen = H.match ? 'game' : 'hostLobby';
    hostBroadcast();
  }
  function hostOpenPeer(code) {
    H.code = code; H.status = 'Verbinde mit Vermittlungsdienst …';
    if (H.peer) try { H.peer.destroy(); } catch (e) { }
    H.peer = Net.peerHost(code, {
      onOpen: () => { H.status = ''; render(); },
      onLink: hostOnLink,
      onError: e => {
        if (!H) return;
        if (e.type === 'unavailable-id') {
          if (H.match) { H.status = 'Code noch belegt – versuche erneut …'; setTimeout(() => H && hostOpenPeer(code), 4000); }
          else hostOpenPeer(Net.randCode());
        } else if (e.type === 'nolib') H.status = 'Verbindungsbibliothek fehlt';
        else if (e.type === 'peer-unavailable') { /* betrifft nur ausgehende Verbindungen */ }
        else {
          H.status = 'Keine Verbindung zum Vermittlungsdienst – neuer Versuch …';
          setTimeout(() => { if (H && H.peer && (H.peer.destroyed || H.peer.disconnected)) hostOpenPeer(H.code); }, 4000);
        }
        render();
      }
    });
  }
  function hostOnLink(L) {
    L.onmsg = m => hostMsg(L, m);
    L.onclose = () => {
      if (!H) return;
      const p = H.players.find(x => x.link === L);
      if (p) { p.link = null; p.online = false; hostBroadcast(); }
    };
  }
  const seatOf = id => H.seats ? H.seats.indexOf(id) : -1;
  function hostMsg(L, m) {
    if (!H || !m) return;
    const p = H.players.find(x => x.link === L);
    if (p) p.last = Date.now();
    switch (m.t) {
      case 'hello': {
        let q = H.players.find(x => x.id === m.id);
        if (!q && H.match) {
          // laufendes Spiel: ein neuer Spieler übernimmt das Blatt eines nicht verbundenen Spielers
          const free = H.players.find(x => !x.local && !x.bot && !x.online);
          if (!free) { L.send({ t: 'full' }); return; }
          const oldName = free.name, seat = seatOf(free.id);
          if (free.link) { const ol = free.link; ol.onclose = null; try { ol.close(); } catch (e) { } free.link = null; }
          free.id = m.id; H.seats[seat] = m.id;
          q = free;
          toast((m.name || 'Spieler') + ' übernimmt den Platz von ' + oldName, 4000);
        }
        if (!q) {
          if (H.players.length >= 4) { L.send({ t: 'full' }); return; }
          q = { id: m.id, name: m.name || 'Spieler' }; H.players.push(q);
        }
        if (q.local) { L.send({ t: 'full' }); return; }
        if (q.link && q.link !== L) { const old = q.link; old.onclose = null; try { old.close(); } catch (e) { } }
        q.link = L; q.online = true; q.last = Date.now();
        if (m.name) q.name = m.name;
        if (H.match) H.match.names[seatOf(q.id)] = q.name;
        if (H.pair && H.pair.waitLink === L) H.pair = null;
        hostBroadcast();
        if (A.screen === 'hostLobby' || A.screen === 'game') toast(q.name + ' ist verbunden');
        break;
      }
      case 'act': {
        if (!p || !H.match) return;
        const r = Doko.act(H.match, seatOf(p.id), m.a);
        if (r.error) L.send({ t: 'err', msg: r.error }); else hostBroadcast();
        break;
      }
      case 'ping': L.send({ t: 'pong' }); break;
    }
  }
  function lobbyInfo() {
    return {
      code: H.code, mode: H.mode, started: !!H.match, rules: H.rules,
      players: H.players.map(p => ({ id: p.id, name: p.name, online: !!(p.local || p.online || p.bot), host: !!p.local, bot: !!p.bot, level: p.level || 1 }))
    };
  }
  function hostSave() {
    if (!H || H.mode === 'test' || H.mode === 'demo') return;
    LS.set('host', { mode: H.mode, code: H.code, players: H.players.map(p => ({ id: p.id, name: p.name, bot: !!p.bot, level: p.level })), seats: H.seats, match: H.match, rules: H.rules, t: Date.now() });
  }
  function hostBroadcast() {
    if (!H) return;
    hostSave();
    const lobby = lobbyInfo();
    for (const p of H.players) {
      if (p.local) continue;
      if (!p.link) continue;
      if (H.match) p.link.send({ t: 'view', v: Doko.view(H.match, seatOf(p.id)), lobby });
      else p.link.send({ t: 'lobby', lobby });
    }
    A.lobby = lobby;
    A.view = H.match ? Doko.view(H.match, seatOf(me.id)) : null;
    if (H.match && A.screen !== 'game') A.screen = 'game';
    render();
    scheduleBots();
  }
  // ---------- Computer-Spieler ----------
  // Stufe 1: einfache Regeln (sofort). Stufe 2–5: Rechnung in ai.js (Web Worker), je höher desto länger.
  const AI = { w: null, id: 0, wait: {}, failed: false };
  function aiRun(kind, know, level) {
    return new Promise(resolve => {
      const id = ++AI.id;
      const done = res => { delete AI.wait[id]; resolve(res); };
      if (!AI.w && !AI.failed) {
        try {
          AI.w = new Worker('ai.js');
          AI.w.onmessage = e => { (window.__thinks = window.__thinks || []).push(e.data.ms); if (window.__thinks.length > 200) window.__thinks.shift(); const f = AI.wait[e.data.id]; if (f) f(e.data.res); };
          AI.w.onerror = () => { AI.failed = true; AI.w = null; for (const k in AI.wait) AI.wait[k](null); };
        } catch (e) { AI.failed = true; }
      }
      if (AI.w) { AI.wait[id] = done; AI.w.postMessage({ id, kind, know, level }); setTimeout(() => AI.wait[id] && done(null), 9000); return; }
      // Ersatz ohne Worker: im Hauptfaden rechnen
      const run = () => { try { done(window.DokoAI.handle({ kind, know, level })); } catch (e) { done(null); } };
      if (window.DokoAI) setTimeout(run, 30);
      else { const sc = document.createElement('script'); sc.src = 'ai.js'; sc.onload = run; sc.onerror = () => done(null); document.head.appendChild(sc); }
    });
  }
  const LVNAME = ['', 'Anfänger', 'Gelegenheit', 'Fortgeschritten', 'Stark', 'Meister'];
  const LVHINT = ['', 'einfache Faustregeln, spielt sofort', 'rechnet das Ausspielen kurz durch, sagt nach Gefühl an', 'rechnet Spiel, Ansagen und Soli, denkt bis 1 s', 'rechnet gründlicher, denkt 1–2 s', 'rechnet am gründlichsten, denkt 2–3 s'];
  function scheduleBots() {
    if (!H || !H.match || !H.players.some(p => p.bot)) return;
    const m = H.match, g = m.g, seq = m.seq;
    H.aiCache = H.aiCache || {};
    let seat = null, st = null, bot = null;
    for (const p of H.players) {
      if (!p.bot) continue;
      const s = seatOf(p.id); if (s < 0) continue;
      const c = H.aiCache[p.id] || (H.aiCache[p.id] = {});
      const x = Doko.aiStep(m, s, p.level || 1, c);
      if (x) { seat = s; st = x; bot = p; break; }
    }
    if (!st) { clearTimeout(H.botT); return; }
    const key = seq + ':' + seat;
    if (H.botKey === key && (H.botBusy === key || H.botT)) return; // läuft schon
    clearTimeout(H.botT); H.botT = null;
    if (!H.botStart || H.botStart.key !== key) H.botStart = { key, t: Date.now() };
    H.botKey = key;
    let delay = 900;
    if (g.phase === 'play') delay = g.trick.length === 0 && g.tricks.length ? 1900 : 750;
    if (g.phase === 'done') delay = 400;
    if (g.phase === 'armut') delay = 1100;
    if (g.phase === 'announce') delay = 500;
    if (g.phase === 'vorbehalt') delay = 700;
    const stale = () => !H || H.match !== m || m.seq !== seq;
    const go = a => {
      const wait = Math.max(0, delay - (Date.now() - H.botStart.t));
      H.botT = setTimeout(() => {
        H.botT = null;
        if (stale()) return;
        let r = a ? Doko.act(m, seat, a) : { error: 'x' };
        if (r.error) { const b = Doko.botAction(m, seat); if (b) r = Doko.act(m, seat, b); }
        if (!r.error) hostBroadcast();
      }, wait);
    };
    if (st.act) return go(st.act);
    H.botBusy = key;
    const cache = H.aiCache[bot.id];
    aiRun(st.ask.kind, st.ask.know, bot.level).then(res => {
      if (H && H.botBusy === key) H.botBusy = null;
      if (stale()) { if (H) scheduleBots(); return; }
      if (st.ask.kind === 'play') return go({ a: 'play', card: res && res.card });
      Doko.aiStore(cache, st.ask.kind, res);
      H.botKey = null; scheduleBots();
    });
  }
  function hostStartMatch() {
    if (H.players.length !== 4) return;
    H.seats = H.players.map(p => p.id);
    const fd = H.firstDealer === 'random' ? null : +H.firstDealer;
    H.match = Doko.newMatch(H.players.map(p => p.name), H.rules, fd);
    H.aiCache = {};
    Doko.startGame(H.match);
    A.screen = 'game';
    hostBroadcast();
  }
  function hostEnd() {
    if (H) clearTimeout(H.botT);
    if (H && H.mode === 'demo') H.match = null;
    if (H) {
      for (const p of H.players) if (p.link) { try { p.link.send({ t: 'bye' }); } catch (e) { } }
      setTimeout(() => {
        if (!H) return;
        for (const p of H.players) if (p.link) try { p.link.close(); } catch (e) { }
        try { H.peer && H.peer.destroy && H.peer.destroy(); } catch (e) { }
        H = null;
      }, 300);
    }
    LS.del('host'); Net.stopCamera();
    A.role = null; A.view = null; A.screen = 'start'; resetTable(); render();
  }

  // Offline: Mitspieler per QR koppeln
  async function hostPair() {
    if (!H) return;
    try { await Net.camera(); } catch (e) { toast('Kamera wird zum Koppeln benötigt'); }
    let o;
    try { o = await Net.rtcOffer(); } catch (e) { toast('Verbindung konnte nicht vorbereitet werden'); return; }
    H.pair = { stage: 'offer', o };
    o.opened.then(L => {
      hostOnLink(L); H.pair = { stage: 'wait', waitLink: L };
      setTimeout(() => { if (H && H.pair && H.pair.waitLink === L) { H.pair = null; render(); } }, 4000);
      if (H.players.length >= 4 && H.players.every(p => p.local || p.online)) Net.stopCamera();
      closeSheetIfPair(); render();
    }).catch(() => { if (H && H.pair && H.pair.o === o) { H.pair = null; toast('Koppeln abgelaufen – bitte neu starten'); closeSheetIfPair(); render(); } });
    showPairSheet();
  }
  function closeSheetIfPair() { if ($('#ov .pairsheet')) closeSheet(); }
  function showPairSheet() {
    if (!H || !H.pair) return;
    const pr = H.pair;
    sheet('Mitspieler koppeln', `<div class="pairsheet">
      <p><b>1.</b> Mitspieler wählt „Platz nehmen“ → <i>Ohne Internet</i> und scannt diesen Code:</p>
      <div class="qr">${Net.qrSvg(pr.o.code, 'L')}</div>
      <p><b>2.</b> Dann zeigt sein Handy einen Antwort-Code. Den hier scannen:</p>
      <video class="scan" id="pv" playsinline muted style="display:none"></video>
      <button class="btn pri" id="pscan">Antwort scannen</button>
      <p class="hint">Alle Handys müssen im selben Hotspot sein (WLAN des Tisch-Handys).</p></div>`, sb => {
      let stop = null;
      $('#ov')._onclose = () => { if (stop) stop(); };
      $('#pscan', sb).onclick = async () => {
        const vid = $('#pv', sb); vid.style.display = 'block'; $('#pscan', sb).style.display = 'none';
        try {
          stop = await Net.scan(vid, async txt => {
            vid.style.display = 'none';
            $('#pscan', sb).style.display = 'block'; $('#pscan', sb).textContent = 'Verbinde …'; $('#pscan', sb).disabled = true;
            try { await pr.o.accept(txt); } catch (e) { toast('Das war kein passender Antwort-Code'); $('#pscan', sb).disabled = false; $('#pscan', sb).textContent = 'Antwort scannen'; }
          }, true);
        } catch (e) { toast('Kamera nicht verfügbar'); }
      };
    });
  }

  // Herzschlag (merkt Verbindungsabbrüche)
  setInterval(() => {
    const now = Date.now();
    if (H) {
      let ch = false;
      for (const p of H.players) {
        if (p.local || !p.link) continue;
        p.link.send({ t: 'ping' });
        if (p.online && p.last && now - p.last > 14000) { p.online = false; ch = true; }
        else if (!p.online && p.last && now - p.last < 6000) { p.online = true; ch = true; }
      }
      if (ch) hostBroadcast();
    }
    if (C && C.link) {
      C.link.send({ t: 'ping' });
      if (C.last && now - C.last > 14000 && C.status === 'ok') { C.status = 'lost'; render(); if (C.mode === 'internet') clientReconnect(); }
    }
  }, 4000);

  // ======================================================================
  //  MITSPIELER (Client)
  // ======================================================================
  function clientStart(mode, code) {
    if (C && C.peer) try { C.peer.destroy(); } catch (e) { }
    C = { mode, code, link: null, status: 'connecting', peer: null, last: 0, tries: 0 };
    A.role = 'client'; H = null;
    if (mode === 'internet' || mode === 'test') { A.screen = 'clientWait'; clientConnect(); LS.set('client', { mode, code, t: Date.now() }); }
    else A.screen = 'joinOffline';
    render();
  }
  function clientConnect() {
    if (!C) return;
    C.status = 'connecting';
    if (C.peer) try { C.peer.destroy(); } catch (e) { }
    if (C.mode === 'test') { C.peer = Net.testJoin({ onLink: clientAttach }); return; }
    C.peer = Net.peerJoin(C.code, {
      onLink: clientAttach,
      onError: e => {
        if (!C) return;
        C.tries++;
        C.status = e.type === 'peer-unavailable' ? 'notfound' : e.type === 'nolib' ? 'nolib' : 'neterr';
        render();
        clearTimeout(C.retryT);
        C.retryT = setTimeout(() => { if (C && !C.link) clientConnect(); }, 3500);
      }
    });
    clearTimeout(C.connT);
    C.connT = setTimeout(() => { if (C && !C.link && C.status === 'connecting') { C.status = 'slow'; render(); clientConnect(); } }, 15000);
  }
  function clientReconnect() {
    if (!C) return;
    if (C.link) { const L = C.link; L.onclose = null; try { L.close(); } catch (e) { } C.link = null; }
    if (C.mode === 'internet' || C.mode === 'test') { clearTimeout(C.retryT); C.retryT = setTimeout(clientConnect, 800); }
    render();
  }
  function clientAttach(L) {
    if (!C) return;
    C.link = L; C.status = 'ok'; C.last = Date.now(); C.tries = 0;
    L.onmsg = clientMsg;
    L.onclose = () => { if (!C || C.link !== L) return; C.link = null; C.status = 'lost'; render(); if (C.mode !== 'offline') { clearTimeout(C.retryT); C.retryT = setTimeout(clientConnect, 1500); } };
    L.send({ t: 'hello', id: me.id, name: me.name });
    render();
  }
  function clientMsg(m) {
    if (!C || !m) return;
    C.last = Date.now();
    if (C.status !== 'ok') { C.status = 'ok'; }
    switch (m.t) {
      case 'lobby': A.lobby = m.lobby; A.view = null; A.screen = 'clientLobby'; render(); break;
      case 'view': A.lobby = m.lobby; A.view = m.v; A.screen = 'game'; render(); break;
      case 'tricks': if (A.view && A.view.gameNo === m.gameNo && A.view.allTricks) { showAllTricks(A.view); toast((m.by || 'Der Tisch') + ' zeigt alle Stiche', 2000); } break;
      case 'err': toast(m.msg); clearPending(); break;
      case 'full': toast('Der Tisch ist schon voll'); clientLeave(); break;
      case 'bye': toast('Der Tisch wurde beendet'); clientLeave(); break;
      case 'ping': C.link && C.link.send({ t: 'pong' }); break;
    }
  }
  function clientLeave() {
    if (C) { clearTimeout(C.retryT); clearTimeout(C.connT); if (C.link) { C.link.onclose = null; try { C.link.close(); } catch (e) { } } if (C.peer) try { C.peer.destroy(); } catch (e) { } }
    C = null; LS.del('client'); Net.stopCamera();
    A.role = null; A.view = null; A.screen = 'start'; resetTable(); render();
  }

  // Aktion senden
  function act(a) {
    if (A.role === 'host' && H && H.match) {
      const r = Doko.act(H.match, seatOf(me.id), a);
      if (r.error) { toast(r.error); clearPending(); } else hostBroadcast();
    } else if (C && C.link) C.link.send({ t: 'act', a });
    else { toast('Keine Verbindung zum Tisch'); clearPending(); }
  }

  // ======================================================================
  //  SEITEN außerhalb des Spiels
  // ======================================================================
  function render() {
    const app = $('#app');
    if (A.screen === 'game' && A.view) { renderTable(A.view); return; }
    if (app.dataset.screen === 'game') resetTable();
    const fn = PAGES[A.screen] || PAGES.start;
    app.dataset.screen = A.screen;
    const html = fn();
    if (app._html !== html) {
      const active = document.activeElement && document.activeElement.id;
      const val = active && document.activeElement.value;
      app.innerHTML = html; app._html = html;
      if (active && $('#' + active)) { const el = $('#' + active); if (val != null) el.value = val; el.focus(); }
      bindPage(A.screen);
    }
  }
  function logo() {
    const cs = ['cQ0', 'hT0', 'dA0'];
    return `<div class="logo"><div class="fan">${cs.map((c, i) => `<img src="${Cards.faceUrl(c)}" style="transform:rotate(${(i - 1) * 18}deg)">`).join('')}</div><h1>WeDoppelkopf</h1></div>`;
  }
  function connSeg() {
    if (prefs.conn !== 'offline') prefs.conn = 'internet';
    const o = [['internet', 'Mit Internet'], ['offline', 'Ohne Internet']];
    return `<div class="seg" id="conn">${o.map(([k, t]) => `<button data-k="${k}" class="${prefs.conn === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      <p class="hint">${{
      internet: 'Jeder nutzt seine eigene Internetverbindung (mobile Daten), kein gemeinsames WLAN nötig. Hat nur ein Handy Netz, macht es einen Hotspot auf – die anderen haben darüber Internet.',
      offline: 'Kein Netz: Ein Handy macht einen Hotspot auf, die anderen verbinden sich damit. Gekoppelt wird per QR-Code in beide Richtungen.'
    }[prefs.conn]}</p>`;
  }
  const PAGES = {
    start() {
      const res = LS.get('host', null);
      const resOk = res && res.t && Date.now() - res.t < 3 * 86400e3 && res.mode !== 'offline';
      const cl = LS.get('client', null);
      const clOk = cl && cl.t && Date.now() - cl.t < 86400e3 && cl.mode === 'internet';
      return `<div class="page">${logo()}<p class="sub">Zu viert am Tisch – jeder mit seinem Handy</p>
        <div class="card-box"><label class="lbl" for="nm">Dein Name</label><input class="inp" id="nm" maxlength="14" value="${esc(me.name)}" placeholder="z. B. Anna" autocomplete="off"></div>
        <div class="card-box"><h2>Verbindung</h2>${connSeg()}</div>
        <button class="btn pri" id="bHost">Tisch eröffnen</button>
        <button class="btn" id="bJoin">Am Tisch Platz nehmen</button>
        <button class="btn" id="bDemo">Gegen den Computer spielen</button>
        ${resOk ? `<button class="btn" id="bResume">Tisch ${esc(res.code)} fortsetzen${res.match ? ' (Spiel ' + res.match.gameNo + ')' : ''}</button>` : ''}
        ${clOk ? `<button class="btn" id="bRejoin">Wieder an Tisch ${esc(cl.code)} setzen</button>` : ''}
        <button class="btn" id="bShare">WeDoppelkopf weitergeben (QR-Code)</button>
        <div class="row" style="margin-top:6px"><button class="btn small" id="bRules">Regeln</button><button class="btn small" id="bLook">Darstellung</button><button class="btn small" id="bHelp">Hilfe</button></div>
        <div class="foot">Version ${VERSION} · <a href="#" id="bAbout">Über diese App</a></div></div>`;
    },
    hostLobby() {
      const L = A.lobby || lobbyInfo();
      const n = H.players.length;
      let top = '';
      if (H.mode === 'internet' || H.mode === 'test') {
        const url = location.origin + location.pathname + '#t=' + H.code;
        top = `<div class="card-box" style="text-align:center"><h2>Tisch-Code</h2><div class="bigcode">${esc(H.code || '…')}</div>
          ${H.code && H.mode !== 'test' ? `<div class="qr">${Net.qrSvg(url, 'M')}</div>` : ''}
          <p class="hint">Mitspieler: „Am Tisch Platz nehmen“, Code eingeben oder QR-Code scannen (auch mit der normalen Kamera-App).</p>
          <div class="status">${esc(H.status)}</div></div>`;
      } else {
        top = `<div class="card-box"><h2>Ohne Internet koppeln</h2>
          <p class="hint" style="margin-top:0">1. Hotspot auf diesem Handy einschalten. 2. Die drei anderen verbinden sich mit dem Hotspot (WLAN). 3. Für jeden Mitspieler „Mitspieler koppeln“ tippen.</p>
          ${n < 4 ? `<button class="btn pri" id="bPair">Mitspieler koppeln (${n}/4)</button>` : ''}</div>`;
      }
      return `<div class="page">${top}
        <div class="card-box"><h2>Sitzordnung (im Uhrzeigersinn)</h2><ul class="plist">
        ${L.players.map((p, i) => `<li><span class="dot ${p.online ? '' : 'off'}"></span><span class="nm">${esc(p.name)}${p.host ? ' <small style="color:var(--dim)">(Tisch)</small>' : ''}</span>${p.bot ? `<button class="lvbtn" data-lvl="${i}" title="Spielstärke ändern">Stufe ${p.level || 1}</button>` : ''}
          <button class="iconbtn" data-up="${i}" ${i === 0 ? 'disabled style="opacity:.3"' : ''}>▲</button>
          ${!p.host ? `<button class="iconbtn" data-kick="${i}">✕</button>` : ''}</li>`).join('')}
        ${[...Array(Math.max(0, 4 - n))].map(() => '<li><span class="dot off"></span><span class="nm" style="color:var(--dim)">wartet …</span></li>').join('')}
        </ul>
        ${n < 4 ? `<button class="btn small" id="bBot" style="margin-top:10px">+ Computer als Mitspieler</button><p class="hint" style="margin-top:4px">Zu dritt oder zu zweit: Der Computer übernimmt die freien Plätze. Mit ✕ wieder entfernen.</p>` : ''}
        <label class="lbl" style="margin-top:12px">Wer gibt zuerst?</label>
        <select class="inp" id="fd" style="font-size:16px;padding:10px"><option value="random">Zufall</option>${L.players.map((p, i) => `<option value="${i}" ${H.firstDealer == i ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
        <button class="btn" id="bRules">Regeln: ${esc(rulesSummary(H.rules))}</button>
        <button class="btn pri" id="bStart" ${n === 4 && L.players.every(p => p.online) ? '' : 'disabled'}>Spiel starten</button>
        <button class="btn" id="bEnd">Tisch schließen</button></div>`;
    },
    join() {
      const hc = (location.hash.match(/t=([A-Za-z0-9]{4})/) || [])[1] || '';
      return `<div class="page">${logo()}
        <div class="card-box"><label class="lbl" for="nm">Dein Name</label><input class="inp" id="nm" maxlength="14" value="${esc(me.name)}" placeholder="z. B. Anna" autocomplete="off"></div>
        <div class="card-box"><h2>Tisch-Code eingeben</h2><input class="inp code" id="code" maxlength="4" value="${esc(hc.toUpperCase())}" autocomplete="off" autocapitalize="characters" spellcheck="false">
        <button class="btn pri" id="bGo">Platz nehmen</button>
        <button class="btn" id="bScan">QR-Code scannen</button>
        <video class="scan" id="vid" playsinline muted style="display:none"></video></div>
        <button class="btn" id="bBack">Zurück</button></div>`;
    },
    joinOffline() {
      const st = C && C.offStage || 'scan';
      let body;
      if (st === 'answer') body = `<p><b>2.</b> Jetzt diesen Code mit dem Tisch-Handy scannen lassen:</p><div class="qr">${Net.qrSvg(C.answer, 'L')}</div><p class="status">Warte auf Verbindung …</p>`;
      else body = `<p><b>1.</b> Mit dem Hotspot des Tisch-Handys verbinden. Dann den Code scannen, den das Tisch-Handy zeigt:</p>
        <video class="scan" id="vid" playsinline muted></video><p class="status" id="st">Kamera startet …</p>`;
      return `<div class="page">${logo()}<div class="card-box"><h2>Ohne Internet koppeln</h2>${body}</div><button class="btn" id="bBack">Abbrechen</button></div>`;
    },
    clientWait() {
      const st = C ? C.status : '';
      const msg = { connecting: 'Verbinde mit Tisch ' + (C && C.code) + ' …', slow: 'Dauert länger … neuer Versuch', notfound: 'Tisch ' + (C && C.code) + ' nicht gefunden – Code richtig? Neuer Versuch …', neterr: 'Keine Internetverbindung? Neuer Versuch …', nolib: 'Verbindungsbibliothek fehlt', lost: 'Verbindung verloren – verbinde neu …', ok: 'Verbunden' }[st] || '';
      return `<div class="page">${logo()}<div class="card-box" style="text-align:center"><h2>Tisch ${esc(C && C.code)}</h2><p class="status">${esc(msg)}</p></div><button class="btn" id="bBack">Abbrechen</button></div>`;
    },
    clientLobby() {
      const L = A.lobby;
      return `<div class="page">${logo()}<div class="card-box"><h2>Am Tisch ${esc(L.code || '')}</h2><ul class="plist">
        ${L.players.map(p => `<li><span class="dot ${p.online ? '' : 'off'}"></span><span class="nm">${esc(p.name)}${p.id === me.id ? ' <small style="color:var(--gold)">(du)</small>' : ''}${p.host ? ' <small style="color:var(--dim)">(Tisch)</small>' : ''}</span></li>`).join('')}
        </ul><p class="status">${C && C.status !== 'ok' ? 'Verbindung unterbrochen …' : 'Warte, bis der Tisch das Spiel startet …'}</p></div>
        <button class="btn" id="bRules">Regeln ansehen</button>
        <button class="btn" id="bBack">Tisch verlassen</button></div>`;
    }
  };
  function rulesSummary(r) {
    const a = [];
    a.push(r.nines === false ? 'ohne Neunen' : 'mit Neunen');
    if (r.dulle2) a.push('zweite Dulle');
    if (r.schweine) a.push(r.superschweine && r.nines !== false ? 'Schweine, Superschweine' : 'Schweine');
    if (r.armut) a.push('Armut');
    if (r.bock) a.push('Bock');
    if (!r.dulle2 && !r.schweine && !r.armut && !r.bock && !r.schmeissen) a.unshift('Turnierregeln');
    return a.join(', ');
  }
  let scanStop = null;
  function stopScan() { if (scanStop) { scanStop(); scanStop = null; } }
  function bindPage(screen) {
    const on = (id, fn) => { const el = $('#' + id); if (el) el.onclick = fn; };
    const nameOk = () => {
      const el = $('#nm'); if (el) { me.name = el.value.trim(); SS.set('name', me.name); }
      if (!me.name) { toast('Bitte zuerst deinen Namen eingeben'); $('#nm') && $('#nm').focus(); return false; }
      return true;
    };
    if (screen === 'start') {
      $('#nm').oninput = e => { me.name = e.target.value.trim(); SS.set('name', me.name); };
      $('#conn').onclick = e => { const b = e.target.closest('button'); if (!b) return; prefs.conn = b.dataset.k; savePrefs(); render(); };
      on('bHost', () => { if (!nameOk()) return; hostCreate(TEST ? 'test' : prefs.conn === 'offline' ? 'offline' : 'internet'); });
      on('bJoin', () => {
        if (!nameOk()) return;
        if (TEST) { clientStart('test', 'TEST'); return; }
        if (prefs.conn === 'offline') clientStart('offline'); else { A.screen = 'join'; render(); }
      });
      on('bDemo', () => askLevel('Gegen den Computer spielen', 'Wie stark sollen Lisa, Max und Tom spielen?', () => { if (!me.name) { me.name = 'Ich'; } hostCreate('demo'); }));
      on('bResume', () => { if (!nameOk()) return; const r = LS.get('host'); hostCreate(r.mode, r); });
      on('bRejoin', () => { if (!nameOk()) return; const c = LS.get('client'); clientStart(c.mode, c.code); });
      on('bShare', showShare);
      on('bRules', showRules); on('bLook', showLook); on('bHelp', () => showHelp()); on('bAbout', e => { e.preventDefault(); showHelp('about'); });
    }
    if (screen === 'hostLobby') {
      on('bPair', hostPair);
      on('bBot', () => askLevel('Computer als Mitspieler', 'Wie stark soll der Computer spielen?', () => {
        if (!H || H.players.length >= 4) return;
        const used = H.players.map(p => p.name);
        const name = BOTNAMES.find(x => !used.includes(x)) || 'PC';
        H.players.push({ id: 'bot-' + Net.randCode(6), name, bot: true, online: true, level: prefs.botLevel || 3 });
        hostBroadcast();
      }));
      on('bStart', hostStartMatch);
      document.querySelectorAll('[data-lvl]').forEach(b => b.onclick = () => {
        const p = H.players[+b.dataset.lvl]; if (!p || !p.bot) return;
        p.level = (p.level || 1) % 5 + 1; prefs.botLevel = p.level; savePrefs(); hostBroadcast();
      });
      on('bEnd', () => { if (confirm('Tisch schließen?')) hostEnd(); });
      on('bRules', showRules);
      $('#fd').onchange = e => { H.firstDealer = e.target.value; };
      $('#app').querySelectorAll('[data-up]').forEach(b => b.onclick = () => {
        const i = +b.dataset.up; if (i < 1) return; const p = H.players; [p[i - 1], p[i]] = [p[i], p[i - 1]]; hostBroadcast();
      });
      $('#app').querySelectorAll('[data-kick]').forEach(b => b.onclick = () => {
        const i = +b.dataset.kick; const p = H.players[i]; if (!p || p.local) return;
        if (p.link) { try { p.link.send({ t: 'full' }); } catch (e) { } const L = p.link; L.onclose = null; setTimeout(() => { try { L.close(); } catch (e) { } }, 200); }
        H.players.splice(i, 1); hostBroadcast();
      });
    }
    if (screen === 'join') {
      $('#nm').oninput = e => { me.name = e.target.value.trim(); SS.set('name', me.name); };
      const go = () => {
        if (!nameOk()) return;
        const code = $('#code').value.trim().toUpperCase();
        if (!/^[A-Z0-9]{4}$/.test(code)) { toast('Der Code hat 4 Zeichen'); return; }
        stopScan(); history.replaceState(null, '', location.pathname + location.search);
        clientStart('internet', code);
      };
      on('bGo', go);
      $('#code').onkeydown = e => { if (e.key === 'Enter') go(); };
      on('bScan', async () => {
        const v = $('#vid'); v.style.display = 'block';
        try {
          scanStop = await Net.scan(v, txt => {
            scanStop = null;
            const m = txt.match(/#t=([A-Za-z0-9]{4})/) || txt.match(/^([A-Za-z0-9]{4})$/);
            if (m) { $('#code').value = m[1].toUpperCase(); go(); }
            else { toast('Das ist kein Tisch-Code'); v.style.display = 'none'; }
          });
        } catch (e) { toast('Kamera nicht verfügbar'); v.style.display = 'none'; }
      });
      on('bBack', () => { stopScan(); A.screen = 'start'; render(); });
    }
    if (screen === 'joinOffline') {
      on('bBack', () => { stopScan(); clientLeave(); });
      const v = $('#vid');
      if (v && !scanStop) {
        Net.scan(v, async txt => {
          scanStop = null;
          if (!/^S1\|o\|/.test(txt)) { toast('Das ist kein Tisch-Code (Ohne Internet)'); C.offStage = 'scan'; A.screen = 'joinOffline'; $('#app')._html = ''; render(); return; }
          try {
            const ans = await Net.rtcAnswer(txt);
            C.answer = ans.code; C.offStage = 'answer'; render();
            ans.opened.then(L => { Net.stopCamera(); C.offStage = null; clientAttach(L); })
              .catch(() => { Net.stopCamera(); toast('Keine Verbindung – gleiche Hotspot? Bitte neu versuchen'); C.offStage = 'scan'; $('#app')._html = ''; render(); });
          } catch (e) { toast('Code nicht lesbar – bitte neu scannen'); C.offStage = 'scan'; $('#app')._html = ''; render(); }
        }, true).then(s => { scanStop = s; const st = $('#st'); if (st) st.textContent = 'Code vor die Kamera halten'; })
          .catch(() => { const st = $('#st'); if (st) st.textContent = 'Kamera nicht verfügbar – Zugriff erlauben'; });
      }
    }
    if (screen === 'clientWait') on('bBack', clientLeave);
    if (screen === 'clientLobby') { on('bBack', clientLeave); on('bRules', showRules); }
  }

  // ======================================================================
  //  SPIELTISCH
  // ======================================================================
  const T = {
    built: false, el: {}, hand: new Map(), trick: new Map(), handRects: {}, sel: new Set(),
    lastTrickN: null, showLast: null, collectT: null, panelSig: '', prev: null, bubbles: {},
    vbOpen: false, vbSel: null, gameNo: null, pending: null, geom: null
  };
  const OPP = ['left', 'top', 'right'];
  const POS = ['me', 'left', 'top', 'right'];
  function resetTable() {
    const app = $('#app'); if (app.dataset.screen === 'game') { app.innerHTML = ''; app._html = ''; }
    T.built = false; T.hand.clear(); T.trick.clear(); T.sel.clear(); T.prev = null; T.panelSig = ''; T.lastTrickN = null; T.showLast = null;
    releaseWake();
  }
  function buildTable() {
    const app = $('#app');
    app.dataset.screen = 'game'; app._html = '';
    app.innerHTML = `<div id="table">
      <div class="tbar"><button class="iconbtn" id="tMenu">☰</button><div class="tinfo" id="tInfo"></div><button class="iconbtn" id="tSize" title="Kartengröße" style="width:auto;padding:0 8px;font-weight:800;line-height:1"><span style="font-size:11px">A</span><span style="font-size:18px">A</span></button><button class="iconbtn" id="tList" style="width:auto;padding:0 10px;font-size:14px;font-weight:700">Liste</button></div>
      <div class="conn" id="tConn"></div><div id="annx"></div>
      <div class="plate left" id="pl-left"></div><div class="plate top" id="pl-top"></div><div class="plate right" id="pl-right"></div><div class="plate me" id="pl-me"></div>
      <div class="backs" id="bk-left"></div><div class="backs" id="bk-top"></div><div class="backs" id="bk-right"></div>
      <div id="panel"></div><div id="kbtn"></div><div id="lbtn"></div>
      <div id="hand"></div></div>`;
    T.el = { table: $('#table'), info: $('#tInfo'), hand: $('#hand'), panel: $('#panel'), conn: $('#tConn'), annx: $('#annx') };
    POS.forEach(p => T.el['pl-' + p] = $('#pl-' + p));
    OPP.forEach(p => { T.el['bk-' + p] = $('#bk-' + p); });
    T.el.table.addEventListener('scroll', () => { T.el.table.scrollTop = 0; T.el.table.scrollLeft = 0; });
    $('#tMenu').onclick = showMenu;
    $('#tList').onclick = showList;
    $('#tSize').onclick = () => { setSize((prefs.size || 0) + 1); toast('Kartengröße: ' + SIZES[prefs.size], 1200); };
    bindHand();
    T.built = true;
    T.geom = null;
    requestWake();
  }
  // Sitzordnung im Uhrzeigersinn: der nächste Spieler sitzt links
  const posOf = (v, s) => POS[(s - v.seat + 4) % 4];
  const seatAt = (v, p) => (v.seat + POS.indexOf(p)) % 4;

  function geometry() {
    const r = T.el.table.getBoundingClientRect();
    const W = r.width, Hh = r.height, land = W > Hh * 1.15;
    let cw, tw, ow;
    if (land) { cw = Math.max(44, Math.min(100, Hh / 5.4, W / 12)); tw = Math.max(44, Math.min(104, Hh / 5.4)); ow = Math.max(18, Math.min(34, Hh / 15)); }
    else { cw = Math.max(48, Math.min(108, W / 5.4, Hh / 7.6)); tw = Math.max(50, Math.min(118, W / 4.4, Hh / 7.2)); ow = Math.max(18, Math.min(34, W / 13)); }
    // Kartengröße (Darstellung): 0 = normal, 1 = groß, 2 = sehr groß
    const f = [1, 1.2, 1.4][prefs.size] || 1;
    cw = land ? Math.min(cw * f, Hh / 3.8) : Math.min(cw * f, W / 4, Hh / 5.8);
    tw = tw * f;
    const top = 50, plateH = 44;
    const ch = cw * 1.5, handH = ch + cw * 0.55 + 6, handTop = Hh - handH;
    const fanH = ow * 1.75;
    // Stichkreuz: etwa 1,72 Kartenhöhen hoch, 2,5 Kartenbreiten breit
    const crossTop = land ? top + plateH + 2 : top + plateH + fanH + 4;
    const crossBottom = handTop - (land ? 2 : 40);
    const roomH = Math.max(80, crossBottom - crossTop);
    tw = Math.min(tw, roomH / 1.72 / 1.5);
    const sideW = land ? Math.min(170, W * 0.22) : Math.min(100, W * 0.25);
    tw = Math.max(38, Math.min(tw, (W - 2 * sideW) / 2.5));
    const th = tw * 1.5;
    const g = { W, H: Hh, land, cw, ch, tw, th, ow, handH, top };
    g.cx = W / 2; g.cy = crossTop + roomH / 2;
    const sideY = land ? Math.max(top + plateH + 6, g.cy - th * 0.75) : Math.max(crossTop, g.cy - th * 0.95);
    g.plate = { top: { x: W / 2, y: top }, left: { x: 8, y: sideY }, right: { x: W - 8, y: sideY } };
    g.fan = {
      top: land ? { x: W / 2 + 118, y: top + 2 } : { x: W / 2, y: top + plateH + 4 },
      left: { x: 8 + ow * 1.5, y: sideY + plateH + 6 },
      right: { x: W - 8 - ow * 1.5, y: sideY + plateH + 6 }
    };
    g.mePlate = { x: 8, y: land ? Hh - 52 : handTop - 46 };
    g.panelBottom = land ? handH - 6 : handH + 50;
    return g;
  }
  function applyGeometry() {
    const g = T.geom = geometry();
    const st = T.el.table.style;
    st.setProperty('--cw', g.cw + 'px'); st.setProperty('--tw', g.tw + 'px'); st.setProperty('--ow', g.ow + 'px');
    const pl = T.el['pl-left'], pr = T.el['pl-right'], pt = T.el['pl-top'], pm = T.el['pl-me'];
    pl.style.left = g.plate.left.x + 'px'; pl.style.top = g.plate.left.y + 'px';
    pr.style.right = (g.W - g.plate.right.x) + 'px'; pr.style.top = g.plate.right.y + 'px';
    pt.style.left = g.plate.top.x + 'px'; pt.style.top = g.plate.top.y + 'px';
    pm.style.left = g.mePlate.x + 'px'; pm.style.top = g.mePlate.y + 'px';
    for (const p of OPP) {
      const b = T.el['bk-' + p]; b.style.left = (g.fan[p].x - g.ow / 2) + 'px'; b.style.top = g.fan[p].y + 'px'; b.style.width = g.ow + 'px';
    }
    T.el.hand.style.height = g.handH + 'px';
    T.el.panel.style.bottom = g.panelBottom + 'px';
  }

  function renderTable(v) {
    if (!T.built) buildTable();
    if (!T.geom || T.resized || T.geom.W < 50) { applyGeometry(); T.resized = false; }
    if (T.geom.W < 50) { clearTimeout(T.geomT); T.geomT = setTimeout(() => { if (A.view && A.screen === 'game') relayout(); }, 300); }
    const prev = T.prev;
    if (T.gameNo !== v.gameNo) {
      // neues Spiel
      if (T.gameNo != null && v.history.length) {
        const h = v.history[v.history.length - 1];
        if (h.passed && h.no === v.gameNo - 1) toast(h.text, 3500);
      }
      T.gameNo = v.gameNo; T.sel.clear(); T.vbOpen = false; T.vbSel = null; T.lastTrickN = v.lastTrick ? v.lastTrick.n : null; T.showLast = null;
      clearTimeout(T.collectT);
      for (const el of T.trick.values()) el.remove(); T.trick.clear();
      T.panelSig = '';
    }
    if (prev && prev.phase !== v.phase) { T.sel.clear(); if (v.phase !== 'vorbehalt') { T.vbOpen = false; T.vbSel = null; } }
    // Hinweise / Ereignisse
    if (prev && prev.gameNo === v.gameNo) {
      const pl = prev.annLog ? prev.annLog.length : 0;
      for (const a of (v.annLog || []).slice(pl)) { bubble(v, a.seat, a.text + '!'); vibrate(40); }
      if (prev.phase !== 'play' && v.phase === 'play' && v.schweine != null && v.game && v.game.type === 'N') bubble(v, v.schweine, 'Schweine!');
      if (prev.phase !== 'play' && v.phase === 'play' && v.superschweine != null && v.game && v.game.type === 'N') setTimeout(() => bubble(v, v.superschweine, 'Superschweine!'), v.schweine != null && v.schweine === v.superschweine ? 1400 : 0);
      if (v.lastTrick && (!prev.lastTrick || prev.lastTrick.n !== v.lastTrick.n)) {
        if (v.lastTrick.partner != null) setTimeout(() => toast(v.names[v.lastTrick.partner] + ' ist Partner der Hochzeit', 3000), 900);
        if (v.lastTrick.alone) setTimeout(() => toast('Kein Partner gefunden – ' + v.names[v.game.decl] + ' spielt allein (Solo)', 3500), 900);
      }
    }
    const myTurnNow = v.turn === v.seat && ['vorbehalt', 'play', 'armut'].includes(v.phase);
    const myTurnBefore = prev && prev.turn === prev.seat && prev.phase === v.phase;
    if (myTurnNow && !myTurnBefore) vibrate(25);
    if (v.phase === 'announce' && v.acks && !v.acks[v.seat] && (!prev || prev.phase !== 'announce')) vibrate(25);
    T.prev = v;
    T.pending = null;
    renderInfo(v); renderPlates(v); renderOpp(v); renderTrick(v); renderHand(v); renderPanel(v); renderAnn(v); renderLastBtn(v); renderConn();
  }
  function renderConn() {
    const el = T.el.conn;
    if (A.role === 'client' && C && C.status !== 'ok') {
      el.style.display = 'block';
      el.innerHTML = C.mode === 'offline' ? 'Verbindung verloren <button id="reP">Neu koppeln</button>' : 'Verbindung unterbrochen – verbinde neu … <button id="reP">Jetzt</button>';
      const b = $('#reP'); if (b) b.onclick = () => { if (C.mode === 'offline') { C.offStage = 'scan'; A.screen = 'joinOffline'; resetTable(); render(); } else { clientReconnect(); toast('Verbinde neu …'); } };
    } else if (A.role === 'host' && H) {
      const off = H.players.filter(p => !p.local && !p.online && !p.bot);
      if (off.length && H.match) {
        el.style.display = 'block';
        el.innerHTML = esc(off.map(p => p.name).join(', ')) + ' nicht verbunden' + (H.mode === 'offline' ? ' <button id="reP">Koppeln</button>' : ' <button id="reP">Code zeigen</button>');
        const b = $('#reP'); if (b) b.onclick = H.mode === 'offline' ? hostPair : showRejoin;
      } else el.style.display = 'none';
    } else el.style.display = 'none';
  }
  // Tisch-Code und QR-Code im laufenden Spiel (zum Wiederverbinden oder Übernehmen)
  function showRejoin() {
    if (!H) return;
    if (H.mode === 'offline') { hostPair(); return; }
    const url = location.origin + location.pathname.replace(/index\.html$/, '') + '#t=' + H.code;
    const off = H.players.filter(p => !p.local && !p.online && !p.bot).map(p => esc(p.name));
    sheet('Wieder an den Tisch', `<div style="text-align:center"><div class="bigcode">${esc(H.code)}</div>
      ${H.mode !== 'test' ? `<div class="qr">${Net.qrSvg(url, 'M')}</div>` : ''}
      <p class="hint">${off.length ? 'Nicht verbunden: <b>' + off.join(', ') + '</b>. ' : ''}Mit „Am Tisch Platz nehmen“ und diesem Code zurückkommen. Der gleiche Spieler bekommt sein Blatt zurück. Kommt jemand anderes, übernimmt er das Blatt des fehlenden Spielers.</p>
      <div class="status">${esc(H.status || '')}</div></div>`);
  }
  function annBadges(v) {
    const b = [];
    const lv = (p, l) => l >= 2 ? Doko.ANNTXT[l].replace('Keine ', 'K').replace('Schwarz', 'SCHW') : '';
    if (v.ann && v.ann.re) b.push(`<span class="badge re">RE${v.ann.re >= 2 ? ' ' + lv('re', v.ann.re) : ''}</span>`);
    if (v.ann && v.ann.ko) b.push(`<span class="badge ko">KONTRA${v.ann.ko >= 2 ? ' ' + lv('ko', v.ann.ko) : ''}</span>`);
    return b.join('');
  }
  function gameLine(v) {
    const N = s => esc(v.names[s]), g = v.game;
    if (!g) return '';
    if (g.kind === 'solo' || g.kind === 'stille') return `${N(g.decl)}: <b style="font-size:13.5px">${esc(v.gameName)}</b>`;
    if (g.kind === 'hochzeit') return `Hochzeit ${N(g.decl)}` + (v.klaert ? (v.partner != null ? ' + ' + N(v.partner) : ' – allein') : ' · Partner offen');
    if (g.kind === 'armut') return v.arm && v.arm.taker != null ? `Armut ${N(v.arm.poor)} + ${N(v.arm.taker)}` : 'Armut';
    return 'Normalspiel';
  }
  function renderInfo(v) {
    let l1 = `<b>Spiel ${v.gameNo}</b> · ${esc(v.names[v.dealer])} gibt`;
    let l2 = '';
    const b = [];
    if (H && H.mode === 'demo') { const lv = H.players.filter(p => p.bot).map(p => p.level || 1); b.push('<span class="badge" style="background:#2b6cb0;color:#fff">PC ' + (lv.every(x => x === lv[0]) ? lv[0] : lv.join('/')) + '</span>'); }
    if (v.bock) b.push(`<span class="badge bock">${v.bock >= 2 ? 'DOPPELBOCK' + (v.bock > 2 ? ' ×' + Math.pow(2, v.bock) : '') : 'BOCK'}</span>`);
    if (v.phase === 'vorbehalt') l2 = 'Gesund oder Vorbehalt?';
    else if (v.phase === 'armut') l2 = 'Armut von ' + esc(v.names[v.arm.poor]);
    else l2 = gameLine(v);
    const nb = (v.queue || []).filter(x => x > 0).length;
    const q = nb ? ` <span class="badge bq" title="Bockspiele vorgemerkt">B×${nb}</span>` : '';
    // Schweine / Superschweine: das ganze Spiel über oben sichtbar
    const pig = (k, t) => `<span class="badge pig">${t}<span class="pn">${esc(v.names[k])}</span></span>`;
    const pigs = (v.phase === 'play' || v.phase === 'done') && v.game && v.game.type === 'N'
      ? (v.superschweine != null ? pig(v.superschweine, 'SUPERSCHWEINE') : '') + (v.schweine != null ? pig(v.schweine, 'SCHWEINE') : '') : '';
    T.el.info.innerHTML = l1 + q + '<br>' + l2 + ' ' + b.join('');
    // Ansagen bleiben das ganze Spiel oben links stehen
    const ax = pigs + annBadges(v);
    if (T.el.annx._h !== ax) { T.el.annx.innerHTML = ax; T.el.annx._h = ax; }
  }
  function partyOfSeat(v, s) {
    if (v.pub && v.pub[s]) return v.pub[s];
    if (s === v.seat && v.myParty) return v.myParty;
    return null;
  }
  function renderPlates(v) {
    const turnSeat = v.phase === 'done' || v.phase === 'announce' ? null : v.turn;
    for (const p of POS) {
      const s = seatAt(v, p);
      const el = T.el['pl-' + p];
      const online = A.lobby && A.lobby.players ? (() => { const id = H ? H.seats && H.seats[s] : null; if (H) { const pl = H.players.find(x => x.id === id); return pl ? !!(pl.local || pl.online || pl.bot) : true; } const lp = A.lobby.players.find(x => x.name === v.names[s]); return lp ? lp.online : true; })() : true;
      const role = [];
      const g = v.game;
      // Angesagt: immer sichtbar und als Ansage gekennzeichnet („Re!“). Aus dem Spiel erschlossen: nur mit Einstellung (blass, ohne „!“).
      const said = (v.annLog || []).filter(a => a.seat === s);
      const inPlay = v.phase === 'play' || v.phase === 'announce';
      if (said.length && (inPlay || v.phase === 'done')) {
        const party = said[0].party, l = v.ann ? v.ann[party] : 0;
        role.push(`<span class="pt ${party}" title="angesagt">${party === 're' ? 'Re' : 'Kontra'}!${l >= 2 ? ' · ' + Doko.ANNTXT[l] : ''}</span>`);
      } else {
        const party = v.phase === 'done' || (prefs.showParty && inPlay) ? partyOfSeat(v, s) : null;
        if (party) role.push(`<span class="pt ${party} inf">${party === 're' ? 'Re' : 'Kontra'}</span>`);
      }
      if (g && g.decl === s && g.kind === 'hochzeit') role.push('<span class="decl">Hochzeit</span>');
      if (g && g.decl === s && g.kind === 'armut') role.push('<span class="decl">Armut</span>');
      if (!role.length && s === v.dealer) role.push('gibt');
      if (v.phase === 'play' || v.phase === 'done') role.push(v.trickCount[s] + ' St.');
      let bub = T.bubbles[s] && T.bubbles[s].until > Date.now() ? T.bubbles[s].text : null;
      if (!bub && v.phase === 'vorbehalt' && v.vb.said[s]) bub = v.vb.said[s];
      if (!bub && v.phase === 'armut' && v.arm && v.arm.said[s]) bub = v.arm.said[s];
      const isSolo = g && (g.solo || g.kind === 'solo') && g.decl === s && v.phase !== 'vorbehalt';
      const html = `<div class="av ${isSolo ? 'declav' : ''}">${esc(initial(v.names[s]))}<span class="dot ${online ? '' : 'off'}"></span>${isSolo ? `<span class="crown" title="Solo">${CROWN}</span>` : ''}</div><div class="tx"><div class="nm">${esc(v.names[s])} <span style="font-weight:600;color:var(--dim);font-size:12.5px">${v.totals[s]}</span></div><div class="rl">${role.join(' · ')}</div></div>${bub ? `<div class="bubble">${esc(bub)}</div>` : ''}`;
      if (el._html !== html) { el.innerHTML = html; el._html = html; }
      el.classList.toggle('turn', turnSeat === s);
    }
  }
  const CROWN = '<svg viewBox="0 0 24 24"><path d="M3 8.5l4.6 3.6L12 4.5l4.4 7.6L21 8.5l-1.9 10H4.9z" fill="#f7cf4a" stroke="#7a5600" stroke-width="1.3" stroke-linejoin="round"/><circle cx="3" cy="8.2" r="1.6" fill="#f7cf4a" stroke="#7a5600"/><circle cx="12" cy="4.2" r="1.6" fill="#f7cf4a" stroke="#7a5600"/><circle cx="21" cy="8.2" r="1.6" fill="#f7cf4a" stroke="#7a5600"/><rect x="4.9" y="16.2" width="14.2" height="2.3" fill="#e0a920"/></svg>';
  function bubble(v, seat, text) {
    T.bubbles[seat] = { text, until: Date.now() + 2600 };
    setTimeout(() => { if (A.view) renderPlates(A.view); }, 2700);
  }
  function renderOpp(v) {
    for (const p of OPP) {
      const s = seatAt(v, p);
      const bk = T.el['bk-' + p];
      const n = v.counts ? v.counts[s] : 0;
      const key = n + '|' + (T.geom && T.geom.ow);
      if (bk._k === key) continue;
      bk._k = key;
      let h = '';
      const tilt = p === 'left' ? 8 : p === 'right' ? -8 : 0;
      const step = n > 10 ? 5.5 : 7;
      for (let i = 0; i < n; i++) {
        const off = i - (n - 1) / 2;
        h += `<img src="${Cards.backUrl()}" style="transform:rotate(${tilt + off * step}deg)">`;
      }
      bk.innerHTML = h;
    }
  }

  // ---------- Stich in der Mitte ----------
  function slot(pos) {
    const g = T.geom, tw = g.tw, th = g.th;
    if (pos === 'me') return { x: g.cx - tw / 2, y: g.cy - th / 2 + th * 0.36, r: 2 };
    if (pos === 'top') return { x: g.cx - tw / 2, y: g.cy - th / 2 - th * 0.36, r: -2 };
    if (pos === 'left') return { x: g.cx - tw / 2 - tw * 0.74, y: g.cy - th / 2, r: -9 };
    return { x: g.cx - tw / 2 + tw * 0.74, y: g.cy - th / 2, r: 9 };
  }
  function originOf(pos, card) {
    const tr = T.el.table.getBoundingClientRect();
    if (pos === 'me') {
      const r = T.handRects[card];
      if (r) return { x: r.left - tr.left, y: r.top - tr.top, w: r.width };
      const g = T.geom; return { x: g.W / 2 - g.cw / 2, y: g.H - g.ch, w: g.cw };
    }
    const b = T.el['bk-' + pos].getBoundingClientRect();
    return { x: b.left - tr.left, y: b.top - tr.top, w: T.geom.ow };
  }
  function mkTcard(card, faceUp) {
    const el = document.createElement('div');
    el.className = 'tcard';
    el.innerHTML = `<img src="${faceUp ? Cards.faceUrl(card) : Cards.backUrl()}" alt="">`;
    T.el.table.appendChild(el);
    return el;
  }
  function place(el, x, y, r, s, o) {
    el.style.transform = `translate(${x}px,${y}px) rotate(${r || 0}deg) scale(${s == null ? 1 : s})`;
    if (o != null) el.style.opacity = o;
  }
  function flyIn(el, from, to) {
    const g = T.geom;
    el.style.transition = 'none';
    place(el, from.x, from.y, 0, from.w / g.tw);
    el.getBoundingClientRect();
    el.style.transition = 'transform .32s cubic-bezier(.2,.8,.2,1),opacity .3s';
    place(el, to.x, to.y, to.r, 1);
  }
  function renderTrick(v) {
    const lt = v.lastTrick;
    // Stich gerade fertig geworden?
    if (lt && lt.n !== T.lastTrickN && (v.phase === 'play' || v.phase === 'done')) {
      T.lastTrickN = lt.n;
      T.showLast = { cards: lt.cards, winner: lt.winner, until: Date.now() + 1500 };
      clearTimeout(T.collectT);
      T.collectT = setTimeout(() => collect(), 1500);
    }
    let display = v.trick ? v.trick.slice() : [];
    if (display.length && T.showLast) collect(true);
    if (!display.length && T.showLast) display = T.showLast.cards;
    const want = new Set(display.map(t => t.card));
    for (const [c, el] of T.trick) if (!want.has(c) && !el._collecting) { el.remove(); T.trick.delete(c); }
    display.forEach((t, i) => {
      let el = T.trick.get(t.card);
      const pos = posOf(v, t.seat);
      const to = slot(pos);
      if (!el) {
        el = mkTcard(t.card, true); T.trick.set(t.card, el);
        flyIn(el, originOf(pos, t.card), to);
      } else place(el, to.x, to.y, to.r, 1);
      el.style.zIndex = 15 + i;
      el.classList.toggle('win', !!(T.showLast && T.showLast.winner === t.seat && display === T.showLast.cards));
    });
  }
  function collect(instant) {
    clearTimeout(T.collectT);
    const sl = T.showLast; T.showLast = null;
    if (!sl || !A.view) return;
    const v = A.view;
    const pos = posOf(v, sl.winner);
    const g = T.geom;
    const target = pos === 'me' ? { x: g.mePlate.x, y: g.mePlate.y - g.th * 0.3 } : originOf(pos, '');
    for (const t of sl.cards) {
      const el = T.trick.get(t.card); if (!el) continue;
      T.trick.delete(t.card);
      if (instant) { el.remove(); continue; }
      el._collecting = true;
      el.style.transition = 'transform .4s ease-in,opacity .4s ease-in';
      place(el, target.x, target.y, 0, 0.35, 0);
      setTimeout(() => el.remove(), 420);
    }
    if (!instant && A.view) setTimeout(() => A.view && renderPanel(A.view), 50);
  }

  // ---------- eigene Hand ----------
  function handMode(v) {
    if (v.phase === 'play' && v.turn === v.seat) return 'play';
    if (v.phase === 'armut' && v.arm.stage === 'give' && v.arm.poor === v.seat) return 'armgive';
    if (v.phase === 'armut' && v.arm.stage === 'return' && v.arm.taker === v.seat) return 'armret';
    return null;
  }
  function sortType(v) {
    if (!prefs.resort) return 'N';
    if (v.phase === 'vorbehalt' && T.vbSel && T.vbSel.v === 'solo') return T.vbSel.solo;
    return v.game ? v.game.type : 'N';
  }
  function handOrder(v) {
    const t = sortType(v);
    return Doko.sortHand(v.hand, t, prefs.order, t === 'N' && v.schweine != null && v.schweine === v.seat, t === 'N' && v.superschweine != null && v.superschweine === v.seat);
  }
  function renderHand(v) {
    const g = T.geom, hEl = T.el.hand;
    const cards = handOrder(v);
    const mode = handMode(v);
    const legal = mode === 'play' && v.legal ? new Set(v.legal) : null;
    const got = (v.phase === 'armut' || v.phase === 'announce') && v.arm && v.arm.got ? new Set(v.arm.got) : null;
    hEl.classList.toggle('myturn', mode === 'play');
    // entfernte Karten: Position merken (für den Flug in die Mitte)
    for (const [c, el] of T.hand) {
      if (!cards.includes(c)) { T.handRects[c] = el.getBoundingClientRect(); el.remove(); T.hand.delete(c); T.sel.delete(c); }
    }
    const n = cards.length; if (!n) return;
    const W = g.W - 20 - g.cw * 0.7;
    const step = n > 1 ? Math.min(g.cw * 0.62, (W - g.cw) / (n - 1)) : 0;
    const total = step * (n - 1) + g.cw;
    const x0 = (g.W - total) / 2;
    const ang = Math.min(2.6, 28 / n);
    const base = g.cw * 0.5;
    cards.forEach((c, i) => {
      let el = T.hand.get(c);
      const isNew = !el;
      if (!el) {
        el = document.createElement('div'); el.className = 'cimg'; el.dataset.c = c;
        el.innerHTML = `<img src="${Cards.faceUrl(c)}" alt="">`;
        hEl.appendChild(el); T.hand.set(c, el);
      }
      const off = i - (n - 1) / 2;
      let y = base + off * off * g.cw * 0.01 + Math.abs(off) * 0.6;
      if (T.sel.has(c) || T.pending === c) y -= g.cw * 0.34;
      const x = x0 + i * step;
      el.style.zIndex = 10 + i;
      const tf = `translate(${x}px,${y}px) rotate(${off * ang}deg)`;
      if (isNew) { el.style.transition = 'none'; el.style.transform = `translate(${x}px,${y + g.ch}px) rotate(${off * ang}deg)`; el.style.opacity = 0; el.getBoundingClientRect(); el.style.transition = ''; el.style.opacity = 1; }
      el.style.transform = tf;
      el.classList.toggle('sel', T.sel.has(c));
      el.classList.toggle('got', !!got && got.has(c) && !T.sel.has(c));
      el.classList.toggle('no', !!legal && !legal.has(c));
      el.classList.toggle('ok', !!legal && legal.has(c));
      if (prefs.four !== el._four) { el._four = prefs.four; el.firstChild.src = Cards.faceUrl(c); }
    });
  }
  function clearPending() { T.pending = null; if (A.view && A.screen === 'game') renderHand(A.view); }
  function bindHand() {
    let down = null;
    const hEl = T.el.hand;
    hEl.addEventListener('pointerdown', e => {
      const el = e.target.closest('.cimg'); if (!el) return;
      down = { c: el.dataset.c, y: e.clientY, x: e.clientX, t: Date.now() };
    });
    hEl.addEventListener('pointerup', e => {
      if (!down) return;
      const d = down; down = null;
      const v = A.view; if (!v) return;
      const dy = e.clientY - d.y;
      tapCard(v, d.c, dy < -32);
    });
    hEl.addEventListener('pointercancel', () => { down = null; });
  }
  function tapCard(v, c, swipe) {
    const mode = handMode(v);
    if (!mode) { if (v.phase === 'play') toast(v.names[v.turn] + ' ist dran', 1200); return; }
    if (mode === 'play') {
      if (v.legal && !v.legal.includes(c)) { toast('Farbe bedienen!', 1400); vibrate(60); return; }
      if (swipe || prefs.oneTap || T.sel.has(c)) { T.sel.clear(); T.pending = c; renderHand(v); act({ a: 'play', card: c }); return; }
      T.sel.clear(); T.sel.add(c); renderHand(v); return;
    }
    // Armut: drei Karten wählen
    if (T.sel.has(c)) T.sel.delete(c);
    else {
      if (T.sel.size >= 3) T.sel.delete(T.sel.values().next().value);
      T.sel.add(c);
    }
    renderHand(v); renderPanel(v, true);
  }

  // ---------- Bedienfeld ----------
  function renderPanel(v, force) {
    const p = T.el.panel;
    const { sig, html, bind } = panelContent(v);
    if (!force && sig === T.panelSig) return;
    T.panelSig = sig;
    p.innerHTML = html;
    if (bind) bind(p);
    fitPanel();
  }
  function fitPanel() {
    const g = T.geom, p = T.el.panel; if (!g) return;
    p.style.bottom = g.panelBottom + 'px';
    const h = p.offsetHeight, avail = g.H - 52 - g.panelBottom;
    if (h > avail) p.style.bottom = Math.max(4, g.H - 52 - h) + 'px';
  }
  const SOLO_ICON = { Q: 'D', J: 'B', F: 'A' };
  const SOLO_HINT = {
    Q: 'Nur die Damen sind Trumpf. Buben und Herz-10 gehören zu ihren Farben.',
    J: 'Nur die Buben sind Trumpf. Damen und Herz-10 gehören zu ihren Farben.',
    F: 'Fleischloser: kein Trumpf. In jeder Farbe A 10 K D B 9.',
    c: 'Trumpf: Herz-10, Damen, Buben, dann Kreuz A 10 K 9.',
    s: 'Trumpf: Herz-10, Damen, Buben, dann Pik A 10 K 9.',
    h: 'Trumpf: Herz-10, Damen, Buben, dann Herz A K 9.',
    d: 'Trumpf wie im Normalspiel – nur spielst du allein.'
  };
  function soloBtn(t, on) {
    const icon = ['c', 's', 'h', 'd'].includes(t) ? Cards.pipSvg(t, 20) : `<span style="font-size:16px;line-height:20px">${SOLO_ICON[t]}</span>`;
    const lab = { Q: 'Damen', J: 'Buben', F: 'Fleischl.', c: 'Kreuz', s: 'Pik', h: 'Herz', d: 'Karo' }[t];
    return `<button data-t="${t}" class="${on ? 'on' : ''}">${icon}${lab}</button>`;
  }
  function panelContent(v) {
    const N = s => esc(v.names[s]);
    const meS = v.seat;
    const none = { sig: 'none', html: '' };
    if (v.phase === 'vorbehalt') {
      if (v.turn !== meS) {
        const txt = v.myVb ? `Du hast „${v.myVb.v === 'gesund' ? 'gesund' : 'Vorbehalt'}“ gesagt – ${N(v.turn)} ist dran …` : `${N(v.turn)} überlegt: gesund oder Vorbehalt …`;
        return { sig: 'vw' + v.turn + !!v.myVb, html: `<div class="waitmsg">${txt}</div>` };
      }
      const o = v.vbOpts || {};
      if (!T.vbOpen) {
        return {
          sig: 'v1', html: `<div class="pbox cp"><div class="q">Gesund oder Vorbehalt?${o.hochzeit ? '<br><small style="color:var(--gold)">Du hast beide Kreuz-Damen.</small>' : ''}</div><div class="btns"><button class="btn pri" data-a="gesund">Gesund</button><button class="btn" data-a="vb">Vorbehalt …</button></div></div>`,
          bind: p => {
            p.querySelector('[data-a=gesund]').onclick = () => {
              if (o.hochzeit && !confirm('Du hast beide Kreuz-Damen. „Gesund“ heißt stille Hochzeit: Du spielst allein gegen drei, das zählt als Solo. Wirklich gesund?')) return;
              act({ a: 'vb', v: 'gesund' });
            };
            p.querySelector('[data-a=vb]').onclick = () => { T.vbOpen = true; renderPanel(v, true); };
          }
        };
      }
      const sel = T.vbSel;
      const ex = [];
      if (o.hochzeit) ex.push(['hochzeit', 'Hochzeit']);
      if (o.armut) ex.push(['armut', 'Armut']);
      if (o.schmeissen) ex.push(['schmeissen', 'Schmeißen']);
      const exH = ex.length ? `<div class="opts">${ex.map(([k, t]) => `<button data-x="${k}" class="${sel && sel.v === k ? 'on' : ''}">${t}</button>`).join('')}</div>` : '';
      let hint = 'Solo oder Sonderspiel wählen';
      if (sel && sel.v === 'solo') hint = SOLO_HINT[sel.solo];
      if (sel && sel.v === 'hochzeit') hint = 'Wer den ersten fremden Stich macht, wird dein Partner' + ({ fehl: ' (erster Fehlstich)', trumpf: ' (erster Trumpfstich)' }[v.rules.hochzeit] || '') + '.';
      if (sel && sel.v === 'armut') hint = 'Du gibst alle Trümpfe (auf 3 Karten aufgefüllt) ab. Wer mitnimmt, spielt mit dir.';
      if (sel && sel.v === 'schmeissen') hint = v.rules.schmeissenVorSolo === false ? 'Die Karten werden neu gegeben – außer jemand spielt ein Solo.' : 'Die Karten werden sofort neu gegeben – auch wenn jemand ein Solo angemeldet hat.';
      return {
        sig: 'v2' + JSON.stringify(sel), html: `<div class="pbox">${exH}
          <div class="gtypes g7">${Doko.SOLOS.map(t => soloBtn(t, sel && sel.v === 'solo' && sel.solo === t)).join('')}</div>
          <div class="valline">${esc(hint)}</div>
          <div class="btns"><button class="btn" id="vBack" style="flex:.6">Zurück</button><button class="btn pri" id="vGo" ${sel ? '' : 'disabled'}>${sel ? (sel.v === 'solo' ? esc(Doko.SOLONAME[sel.solo]) + ' ansagen' : 'Ansagen') : 'Auswählen'}</button></div></div>`,
        bind: p => {
          p.querySelectorAll('[data-t]').forEach(x => x.onclick = () => { T.vbSel = { v: 'solo', solo: x.dataset.t }; renderHand(v); renderPanel(v, true); });
          p.querySelectorAll('[data-x]').forEach(x => x.onclick = () => { T.vbSel = { v: x.dataset.x }; renderHand(v); renderPanel(v, true); });
          p.querySelector('#vBack').onclick = () => { T.vbOpen = false; T.vbSel = null; renderHand(v); renderPanel(v, true); };
          p.querySelector('#vGo').onclick = () => { const s = T.vbSel; if (!s) return; act(s.v === 'solo' ? { a: 'vb', v: 'solo', solo: s.solo } : { a: 'vb', v: s.v }); };
        }
      };
    }
    if (v.phase === 'armut') {
      const a = v.arm;
      if (a.stage === 'give') {
        if (a.poor !== meS) return { sig: 'ag', html: `<div class="waitmsg">${N(a.poor)} hat Armut und legt drei Karten bereit …</div>` };
        const sel = [...T.sel];
        const myTr = v.hand.filter(c => Doko.effOf(c, Doko.ctx('N')) === 'T');
        const okSel = sel.length === 3 && myTr.every(c => sel.includes(c));
        return {
          sig: 'agm' + sel.join(), html: `<div class="pbox cp"><div class="q"><b>Armut:</b> Drei Karten zum Abgeben antippen – alle ${myTr.length} Trümpfe müssen dabei sein.</div><div class="btns"><button class="btn pri" id="aOk" ${okSel ? '' : 'disabled'}>Abgeben</button></div></div>`,
          bind: p => { p.querySelector('#aOk').onclick = () => { const c = [...T.sel]; T.sel.clear(); act({ a: 'armgive', cards: c }); }; }
        };
      }
      if (a.stage === 'ask') {
        if (v.turn !== meS) return { sig: 'aw' + v.turn, html: `<div class="waitmsg">Armut von ${N(a.poor)} – ${N(v.turn)} überlegt, ob er mitnimmt …</div>` };
        return {
          sig: 'aa' + v.gameNo, html: `<div class="pbox cp"><div class="q"><b>${N(a.poor)}</b> hat Armut (höchstens 3 Trümpfe) und gibt dir drei Karten. Nimmst du mit? Dann spielt ihr zusammen als Re.</div><div class="btns"><button class="btn pri" data-a="armtake">Mitnehmen</button><button class="btn" data-a="armno">Nein</button></div></div>`,
          bind: p => p.querySelectorAll('[data-a]').forEach(x => x.onclick = () => act({ a: x.dataset.a }))
        };
      }
      if (a.stage === 'return') {
        if (a.taker !== meS) return { sig: 'ar', html: `<div class="waitmsg">${N(a.taker)} nimmt die Armut mit und gibt drei Karten zurück …</div>` };
        const sel = [...T.sel];
        return {
          sig: 'arm' + sel.join(), html: `<div class="pbox cp"><div class="q">Du hast drei Karten bekommen (gold umrandet, ${a.gaveTrumps} Trumpf${a.gaveTrumps === 1 ? '' : 'e'}). Drei Karten an ${N(a.poor)} zurückgeben:</div><div class="btns"><button class="btn pri" id="rOk" ${sel.length === 3 ? '' : 'disabled'}>Zurückgeben</button></div></div>`,
          bind: p => { p.querySelector('#rOk').onclick = () => { const c = [...T.sel]; T.sel.clear(); act({ a: 'armret', cards: c }); }; }
        };
      }
      return none;
    }
    if (v.phase === 'announce') {
      const g = v.game, acks = v.acks || [true, true, true, true];
      if (!acks[meS]) {
        let head, big, sub;
        if (g.kind === 'solo') {
          head = `<span class="crown sm">${CROWN}</span> <b>${N(g.decl)}</b> spielt`;
          const icon = ['c', 's', 'h', 'd'].includes(g.type) ? Cards.pipSvg(g.type, 34) : `<span class="gico">${SOLO_ICON[g.type]}</span>`;
          big = `${icon}<span>${esc(v.gameName)}</span>`;
          sub = esc(SOLO_HINT[g.type].replace('du allein', g.decl === meS ? 'du allein' : 'er allein')) + ' · ' + (v.rules.solistAus ? 'Der Solist kommt raus.' : N(v.vorhand) + ' kommt raus.');
        } else if (g.kind === 'hochzeit') {
          head = `<b>${N(g.decl)}</b> hat beide Kreuz-Damen`;
          big = '<span>Hochzeit</span>';
          sub = ({ fehl: 'Der erste Fehlstich', trumpf: 'Der erste Trumpfstich' }[v.rules.hochzeit] || 'Der erste Stich') + ', den ein anderer macht (bis zum 3. Stich), bestimmt den Partner.';
        } else {
          head = `Armut von <b>${N(g.decl)}</b>`;
          big = `<span>${N(v.arm.taker)} nimmt mit</span>`;
          sub = `${v.arm.gaveTrumps} Trumpf${v.arm.gaveTrumps === 1 ? '' : 'e'} abgegeben, ${v.arm.backTrumps} zurück. Beide spielen als Re.`;
        }
        return {
          sig: 'an' + v.gameNo, html: `<div class="pbox ann"><div class="annh">${head}</div><div class="anng">${big}</div><div class="annx">${sub}</div><button class="btn pri" id="annOk">OK</button></div>`,
          bind: p => { p.querySelector('#annOk').onclick = () => act({ a: 'ack' }); }
        };
      }
      const wait = [0, 1, 2, 3].filter(x => !acks[x]).map(N).join(', ');
      return { sig: 'aw' + acks.join(), html: `<div class="waitmsg">${esc(v.gameName)} – warte auf OK von ${wait}</div>` };
    }
    if (v.phase === 'play') {
      if (v.turn === meS && v.trick.length === 0 && v.tricksPlayed === 0) return { sig: 'pa', html: `<div class="waitmsg">Du spielst aus</div>` };
      return none;
    }
    if (v.phase === 'done') {
      const wait = T.showLast ? T.showLast.until - Date.now() : 0;
      if (wait > 0) { setTimeout(() => A.view && renderPanel(A.view), wait + 80); return none; }
      return resultPanel(v);
    }
    return none;
  }
  // Knopf „Letzter Stich“ direkt auf dem Tisch
  function renderLastBtn(v) {
    const el = $('#lbtn'); if (!el) return;
    const on = !!(v.lastTrick && (v.phase === 'play' || v.phase === 'done'));
    const g = T.geom, tr = T.el.table.getBoundingClientRect();
    if (g) {
      const land = tr.width > tr.height;
      const k = $('#kbtn'), kw = k && k.firstChild ? k.firstChild.offsetWidth + 18 : 10;
      el.style.top = (land ? g.mePlate.y + 4 : g.mePlate.y - 38) + 'px';
      el.style.right = (land ? kw : 10) + 'px';
    }
    if (el._on === on) return;
    el._on = on;
    el.innerHTML = on ? '<button class="lb" title="Letzten Stich zeigen">↺ Letzter Stich</button>' : '';
    if (on) el.firstChild.onclick = showLast;
  }
  // Ansage-Knopf (Re, Kontra, keine 90 …)
  function renderAnn(v) {
    const el = $('#kbtn'); if (!el) return;
    const k = v.phase === 'play' && v.canAnn ? v.annText : '';
    if (el._k === k) return;
    el._k = k;
    el.innerHTML = k ? `<button class="kb">${esc(k)}</button>` : '';
    const g = T.geom;
    el.style.top = (g.mePlate.y + 4) + 'px';
    const b = el.firstChild;
    if (b) b.onclick = () => {
      const lvl = A.view && A.view.canAnn;
      const q = lvl === 1 ? `${k} ansagen? ${A.view.rules.annDouble ? 'Das Spiel zählt dann doppelt' : 'Das Spiel zählt 2 Punkte mehr'} – für die Partei, die gewinnt.`
        : lvl === 5 ? 'Schwarz absagen? Deine Partei muss dann alle Stiche machen.'
          : `${k} absagen? Die Gegner müssen dann unter ${[0, 0, 90, 60, 30][lvl]} Augen bleiben, sonst verliert deine Partei.`;
      if (confirm(q)) act({ a: 'ann' });
    };
    renderLastBtn(v);
  }
  function resultPanel(v) {
    const r = v.result; if (!r) return { sig: 'x', html: '' };
    const N = s => esc(v.names[s]);
    const meWon = r.deltas[v.seat] > 0;
    let head;
    if (r.solo) head = `${N(r.decl)} ${r.winner === 're' ? 'gewinnt' : 'verliert'} ${esc(r.gameName)}`;
    else head = r.winner ? `${r.winner === 're' ? 'Re' : 'Kontra'} gewinnt` : 'Keine Partei gewinnt';
    const reN = r.re.map(N).join(' & '), koN = [0, 1, 2, 3].filter(s => !r.re.includes(s)).map(N).join(' & ');
    const sub = `Re (${reN}) <b>${r.rePts}</b> : <b>${r.koPts}</b> Kontra${r.solo ? '' : ' (' + koN + ')'}`;
    const grp = p => r.items.filter(i => i.p === p).map(i => esc(i.t) + (i.n > 1 ? ' +' + i.n : ''));
    const re = grp('re'), ko = grp('ko');
    const lines = (re.length ? `<b>Re:</b> ${re.join(' · ')}` : '') + (re.length && ko.length ? '<br>' : '') + (ko.length ? `<b>Kontra:</b> ${ko.join(' · ')}` : '');
    const dblTxt = r.annMult > 1 ? `${Math.abs(r.raw)} × ${r.annMult} (Re/Kontra) = ` : '';
    const calc = `Spielwert ${dblTxt}${Math.abs(r.base)}${r.mult > 1 ? ' × ' + r.mult + ' (Bock) = ' + Math.abs(r.value) : ''}${r.solo ? ' · Solist ×3' : ''}`;
    const meReady = v.ready[v.seat];
    const readyTxt = [0, 1, 2, 3].filter(s => !v.ready[s]).map(N).join(', ');
    const html = `<div class="pbox result"><h3 class="${meWon ? 'won' : 'lost'}">${head}</h3><div class="calc">${sub}</div>
      <div class="calc" style="text-align:left">${lines}<br>${calc}</div>
      <table>${[0, 1, 2, 3].map(s => `<tr><td>${N(s)} <small style="color:var(--dim)">${r.re.includes(s) ? 'Re' : 'Kontra'}</small></td><td class="n ${cls(r.deltas[s])}">${r.deltas[s] ? signed(r.deltas[s]) : '–'}</td><td class="n">${v.totals[s]}</td></tr>`).join('')}</table>
      ${r.bockTriggers && r.bockTriggers.length ? `<div class="calc" style="color:var(--gold)">Bockrunde! (${r.bockTriggers.map(esc).join(', ')})</div>` : ''}
      <div class="btns"><button class="btn" id="rList" style="flex:.6">Liste</button>${canShowTricks() ? '<button class="btn" id="rTricks" style="flex:.8">Alle Stiche</button>' : ''}<button class="btn pri" id="rGo" ${meReady ? 'disabled' : ''}>${meReady ? 'Warte auf ' + readyTxt : 'Weiter'}</button></div></div>`;
    return {
      sig: 'r' + v.gameNo + v.ready.join(), html,
      bind: p => {
        p.querySelector('#rGo').onclick = () => act({ a: 'ready' }); p.querySelector('#rList').onclick = showList;
        const t = p.querySelector('#rTricks'); if (t) t.onclick = hostShowTricks;
      }
    };
  }

  // ======================================================================
  //  Menü, Liste, Regeln, Darstellung, Hilfe
  // ======================================================================
  function showMenu() {
    const items = [['share', 'App teilen (QR-Code)'], ['list', 'Spielliste'], ['last', 'Letzter Stich'], ['rules', 'Regeln'], ['look', 'Darstellung'], ['help', 'Hilfe']];
    if (A.role === 'host' && H && H.mode === 'offline') items.push(['pair', 'Mitspieler neu koppeln']);
    if (A.role === 'host' && H && H.mode !== 'offline' && H.mode !== 'demo') items.push(['rejoin', 'Tisch-Code zeigen (Wiederverbinden)']);
    if (A.role === 'host' && H && H.players.some(p => p.bot)) items.push(['lvl', 'Computer-Stärke ändern']);
    items.push(A.role === 'host' ? ['end', H && H.mode === 'demo' ? 'Spiel beenden' : 'Tisch beenden'] : ['leave', 'Tisch verlassen']);
    sheet('Menü', `<div class="menu">${items.map(([k, t]) => `<button data-k="${k}">${t}</button>`).join('')}</div>`, sb => {
      sb.onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        const k = b.dataset.k; closeSheet();
        if (k === 'share') showShare();
        if (k === 'list') showList();
        if (k === 'last') showLast();
        if (k === 'rules') showRules();
        if (k === 'look') showLook();
        if (k === 'help') showHelp();
        if (k === 'pair') hostPair();
        if (k === 'rejoin') showRejoin();
        if (k === 'lvl') showLevels();
        if (k === 'end' && (H && H.mode === 'demo' ? true : confirm('Tisch beenden? Das Spiel endet für alle.'))) hostEnd();
        if (k === 'leave' && confirm('Tisch verlassen?')) clientLeave();
      };
    });
  }
  // Spielstärke abfragen, dann weiter
  function askLevel(title, q, then) {
    const cur = prefs.botLevel || 3;
    sheet(title, `<p style="margin:0 0 10px">${q}</p><div class="menu">${[1, 2, 3, 4, 5].map(l => `<button data-l="${l}"${l === cur ? ' class="on" style="outline:2px solid var(--gold,#e8b84a)"' : ''}><b>${l}</b> · ${LVNAME[l]}<small style="display:block;opacity:.7;font-weight:normal">${LVHINT[l]}</small></button>`).join('')}</div>`, sb => {
      sb.onclick = e => { const b = e.target.closest('button[data-l]'); if (!b) return; prefs.botLevel = +b.dataset.l; savePrefs(); closeSheet(); then(); };
    });
  }
  function showLevels() {
    const bots = H.players.filter(p => p.bot);
    const html = () => bots.map((p, i) => `<label class="lbl">${esc(p.name)}</label><div class="seg" data-b="${i}">${[1, 2, 3, 4, 5].map(l => `<button data-l="${l}" class="${(p.level || 1) === l ? 'on' : ''}">${l}</button>`).join('')}</div>`).join('') +
      `<p class="hint">1 Anfänger · 2 Gelegenheit · 3 Fortgeschritten · 4 Stark · 5 Meister. Je stärker, desto länger denkt der Computer (bis etwa 3 Sekunden). Gilt ab dem nächsten Zug.</p>`;
    sheet('Computer-Stärke', `<div id="lvBox">${html()}</div>`, sb => {
      sb.onclick = e => {
        const b = e.target.closest('button[data-l]'); const seg = b && b.closest('[data-b]'); if (!seg) return;
        bots[+seg.dataset.b].level = +b.dataset.l; prefs.botLevel = +b.dataset.l; savePrefs();
        $('#lvBox').innerHTML = html(); hostBroadcast();
      };
    });
  }
  function showList() {
    const v = A.view; if (!v) return;
    const rows = v.history.map(h => `<tr><td>${h.no}</td><td>${esc(h.text)}${h.bock ? ` <span class="badge bock">${h.bock >= 2 ? 'B×' + h.bock : 'B'}</span>` : ''}${h.ann ? ` <span class="badge kontra">${esc(h.ann)}</span>` : ''}</td>${h.deltas.map(d => `<td class="${cls(d)}">${d ? signed(d) : ''}</td>`).join('')}</tr>`).join('');
    const nb = v.queue.filter(x => x > 0).length;
    const q = nb ? `<p class="hint">Als Nächstes: ${v.queue.filter(x => x > 0).map(x => x >= 2 ? 'Doppelbock' : 'Bock').join(', ')}</p>` : '';
    sheet('Spielliste', `<table class="list"><thead><tr><th>#</th><th>Spiel</th>${v.names.map(n => `<th>${esc(n)}</th>`).join('')}</tr></thead><tbody>${rows || '<tr><td></td><td>Noch kein Spiel beendet</td><td></td><td></td><td></td><td></td></tr>'}</tbody>
      <tfoot><tr><td></td><td>Summe</td>${v.totals.map(t => `<td>${t}</td>`).join('')}</tr></tfoot></table>${q}
      <p class="hint">Gewinner bekommen den Spielwert, Verlierer verlieren ihn. Beim Solo zählt der Solist dreifach. Die Summe ist immer null.</p>`);
  }
  // Alle Stiche nach Spielende. Nur das Tisch-Handy kann sie öffnen – dann sehen sie alle.
  function canShowTricks() { return A.role === 'host' && !!H; }
  function hostShowTricks() {
    const v = A.view; if (!v || !v.allTricks || !H) return;
    for (const p of H.players) if (!p.local && p.link) p.link.send({ t: 'tricks', gameNo: v.gameNo, by: me.name });
    showAllTricks(v);
  }
  function showAllTricks(v) {
    const N = s => esc(v.names[s]);
    const r = v.result;
    const party = s => r && r.re.includes(s) ? '<span class="pt re" style="font-size:9.5px">Re</span>' : '<span class="pt ko" style="font-size:9.5px">Kontra</span>';
    const rows = v.allTricks.map((t, i) => {
      const pts = Doko.points(t.cards.map(x => x.card));
      return `<div class="trow"><div class="th"><b>${i + 1}.</b> an <b>${N(t.winner)}</b> <span>${pts} Augen</span></div>
        <div class="tc">${t.cards.map((x, k) => `<div class="${x.seat === t.winner ? 'w' : ''}"><img src="${Cards.faceUrl(x.card)}" alt=""><small>${k === 0 ? '▸ ' : ''}${N(x.seat)}</small></div>`).join('')}</div></div>`;
    }).join('');
    const sum = [0, 1, 2, 3].map(s => `<tr><td>${N(s)} ${party(s)}</td><td class="n">${v.trickCount[s]} Stich${v.trickCount[s] === 1 ? '' : 'e'}</td><td class="n">${v.won ? v.won[s] : ''} Augen</td></tr>`).join('');
    sheet('Alle Stiche – Spiel ' + v.gameNo, `<table class="list" style="margin-bottom:8px">${sum}</table>
      <p class="hint" style="margin-top:0">▸ = hat ausgespielt · gold umrandet = gewinnt den Stich</p>${rows}`);
  }
  function showLast() {
    const v = A.view;
    if (!v || !v.lastTrick) { toast('Noch kein Stich gespielt'); return; }
    const lt = v.lastTrick;
    sheet('Letzter Stich', `<div style="display:flex;gap:8px;justify-content:center;margin:10px 0">${lt.cards.map(t => `<div style="text-align:center"><img src="${Cards.faceUrl(t.card)}" style="width:68px;border-radius:6px;box-shadow:0 2px 8px rgba(0,0,0,.4)"><div class="hint">${esc(v.names[t.seat])}</div></div>`).join('')}</div><p style="text-align:center">Stich an <b>${esc(v.names[lt.winner])}</b> · ${Doko.points(lt.cards.map(t => t.card))} Augen</p>`);
  }
  const RULE_ITEMS = [
    ['nines', 'Mit Neunen (48 Karten)', 'Aus: ohne Neunen, 40 Karten, jeder hat 10 Karten.'],
    ['ansagen', 'Ansagen', 'Re/Kontra (+2) bis zur zweiten eigenen Karte, danach je eine Karte später keine 90, keine 60, keine 30, schwarz.'],
    ['annDouble', 'Re und Kontra verdoppeln (Hausregel)', 'Statt je +2 Punkte verdoppelt jede Ansage den Spielwert: Re ×2, Kontra noch einmal ×2. Absagen zählen weiter je +1.', 'ansagen'],
    ['sonder', 'Sonderpunkte', 'Doppelkopf (Stich mit 40 Augen), Fuchs gefangen, Karlchen (Kreuz-Bube macht den letzten Stich). Nicht im Solo.'],
    ['dulle2', 'Zweite Dulle sticht die erste (Hausregel)', 'Außer im letzten Stich. Aus: die erste Herz-10 gewinnt.'],
    ['schweine', 'Schweine (Hausregel)', 'Wer beide Karo-Asse hat, hat die höchsten Trümpfe (über der Dulle). Dann zählt kein Fuchs.'],
    ['superschweine', 'Superschweine (Hausregel)', 'Wer beide Karo-Neunen hat, hat die allerhöchsten Trümpfe – noch über den Schweinen. Gilt nur, wenn es im Spiel auch Schweine gibt, und nur mit Neunen.', 'schweine'],
    ['karlchenFang', 'Karlchen gefangen (Hausregel)', 'Fängt eine Partei im letzten Stich den Kreuz-Buben der Gegner: +1.', 'sonder'],
    ['armut', 'Armut (Hausregel)', 'Wer höchstens 3 Trümpfe hat, gibt seine Trümpfe (auf 3 Karten aufgefüllt) ab. Wer mitnimmt, gibt 3 Karten zurück und spielt mit ihm als Re. Nimmt keiner, wird neu gegeben.'],
    ['schmeissen', 'Schmeißen (Hausregel)', 'Bei 5 Neunen oder 5 Königen darf neu gegeben werden.'],
    ['schmeissenVorSolo', 'Schmeißen geht vor Solo', 'An: Wer schmeißt, beendet das Spiel sofort, auch wenn jemand ein Solo angemeldet hat. Aus: Ein Solo geht vor, geschmissen wird nur ohne Solo.', 'schmeissen'],
    ['solistAus', 'Solist spielt aus', 'Aus: Wie immer kommt der Spieler links vom Geber raus.'],
    ['bock', 'Bockrunden (Hausregel)', 'In einer Bockrunde zählen alle Spiele doppelt, bei Überschneidung vierfach (Doppelbock).'],
    ['bock120', 'Auslöser: 120 zu 120', '', 'bock'],
    ['bockSolo', 'Auslöser: Solo verloren', '', 'bock'],
    ['bockAnsage', 'Auslöser: angesagte Partei verliert', '', 'bock']
  ];
  function showRules() {
    const canEdit = A.role === 'host' || !A.role;
    const r = A.role === 'host' && H ? H.rules : A.role === 'client' && A.lobby ? A.lobby.rules : Object.assign({}, Doko.DEFAULT_RULES, LS.get('rules', {}));
    const val = k => k === 'nines' ? r.nines !== false : k === 'schmeissenVorSolo' ? r.schmeissenVorSolo !== false : !!r[k];
    const draw = sb => {
      sb.innerHTML = `${canEdit ? `<div class="row" style="margin-bottom:6px"><button class="btn small" id="rOff">Turnierregeln (DDV)</button><button class="btn small" id="rHouse">Mit Hausregeln</button></div>` : '<p class="hint">Die Regeln legt das Tisch-Handy fest.</p>'}
        ${RULE_ITEMS.map(([k, t, d, dep]) => `<div class="tog ${dep ? 'indent' : ''}"><span>${esc(t)}${d ? `<small>${esc(d)}</small>` : ''}</span><div class="sw ${val(k) ? 'on' : ''} ${(!canEdit || (dep && !r[dep])) ? 'dis' : ''}" data-k="${k}"></div></div>`).join('')}
        <div class="tog"><span>Hochzeit: Partner wird, wer …<small>bis zum 3. Stich; danach spielt der Hochzeiter allein (Solo)</small></span><select class="inp" id="hzMode" style="width:150px;padding:6px;font-size:15px" ${canEdit ? '' : 'disabled'}>${[['first', 'ersten Stich macht'], ['fehl', 'ersten Fehlstich macht'], ['trumpf', 'ersten Trumpfstich macht']].map(([k, t]) => `<option value="${k}" ${(r.hochzeit || 'first') === k ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="tog"><span>Spiele je Bockrunde</span><select class="inp" id="bLen" style="width:80px;padding:6px;font-size:16px" ${canEdit ? '' : 'disabled'}>${[4, 8].map(n => `<option ${r.bockLen == n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        ${H && H.match ? '<p class="hint">Änderungen gelten ab dem nächsten Spiel.</p>' : ''}
        <h3>Kurz erklärt</h3>
        <p>Gespielt wird zu viert mit 48 Karten (zweimal 9, 10, B, D, K, A in jeder Farbe), jeder bekommt 12. Die Spieler mit den Kreuz-Damen sind die <b>Re</b>-Partei, die anderen beiden <b>Kontra</b>. Wer zu wem gehört, zeigt sich erst im Spiel.</p>
        <p><b>Trümpfe</b> (von oben): Herz-10 (Dulle), Kreuz-, Pik-, Herz-, Karo-Dame, Kreuz-, Pik-, Herz-, Karo-Bube, Karo A 10 K 9. Fehlfarben: Kreuz und Pik A 10 K 9, Herz A K 9. Farbe bzw. Trumpf muss bedient werden. Bei zwei gleichen Karten gewinnt die zuerst gespielte. Hausregeln: Wer beide Karo-Asse hat, hat <b>Schweine</b> (über der Dulle); wer beide Karo-Neunen hat, <b>Superschweine</b> (noch darüber, aber nur, wenn es auch Schweine gibt). Beides steht das ganze Spiel über oben in der Kopfzeile.</p>
        <p>Re gewinnt mit 121 Augen, Kontra mit 120. Gewonnen +1, gegen die Alten (Kontra gewinnt) +1, Gegner unter 90/60/30 Augen je +1, schwarz +1, Re bzw. Kontra angesagt je +2 (Hausregel: verdoppelt), jede Absage +1.</p>
        <p><b>Vorbehalt:</b> Vor dem Spiel sagt jeder „gesund“ oder „Vorbehalt“. Vorbehalte sind Soli (Damen, Buben, Fleischloser, Farbsoli – der Solist spielt allein gegen drei und zählt dreifach), die Hochzeit (beide Kreuz-Damen: der erste fremde Stich bestimmt den Partner) und je nach Hausregeln Armut und Schmeißen. Ein Solo geht vor Hochzeit und Armut. Beim Schmeißen ist einstellbar, ob es auch vor einem Solo geht (Wer schmeißt, beendet das Spiel sofort) oder ob ein Solo vorgeht.</p>`;
      if (!canEdit) return;
      sb.querySelectorAll('.sw').forEach(s => s.onclick = () => {
        const k = s.dataset.k;
        if (k === 'nines') r.nines = r.nines === false; else if (k === 'schmeissenVorSolo') r.schmeissenVorSolo = r.schmeissenVorSolo === false; else r[k] = !r[k];
        commit();
      });
      sb.querySelector('#bLen').onchange = e => { r.bockLen = +e.target.value; commit(); };
      sb.querySelector('#hzMode').onchange = e => { r.hochzeit = e.target.value; commit(); };
      sb.querySelector('#rOff').onclick = () => { Object.assign(r, Doko.OFFICIAL); commit(); };
      sb.querySelector('#rHouse').onclick = () => { Object.assign(r, Doko.DEFAULT_RULES); commit(); };
      function commit() {
        LS.set('rules', r);
        if (H) { H.rules = r; if (H.match) H.match.rules = Object.assign({}, r); hostBroadcast(); }
        draw(sb);
      }
    };
    sheet('Regeln', '', draw);
  }
  function showLook() {
    const items = [['showParty', 'Erkannte Parteien anzeigen', 'Angesagtes Re/Kontra steht immer beim Namen (mit „!“). Ein: Zusätzlich blass die Partei, sobald sie sich aus dem Spiel sicher ergibt – eigene Partei, gespielte Kreuz-Dame oder Sonderspiel.'],
      ['four', 'Vierfarbiges Blatt', 'Kreuz schwarz, Pik grün, Herz rot, Karo gelb – wie im Turnier'],
      ['oneTap', 'Karte mit einem Tipp spielen', 'Sonst: antippen hebt die Karte an, nochmal tippen (oder nach oben wischen) spielt sie'],
      ['vibrate', 'Vibrieren, wenn ich dran bin', 'Nur Android']];
    const draw = sb => {
      sb.innerHTML = `<div class="tog" style="display:block"><span>Kartengröße<small>Jederzeit umstellbar, auch über den Knopf <b>A A</b> oben im Spiel</small></span>
          <div class="seg" id="szSeg" style="margin-top:8px">${SIZES.map((t, i) => `<button data-s="${i}" class="${(prefs.size || 0) === i ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div></div>
        <div class="tog" style="display:block"><span>Reihenfolge der Farben<small>Farben mit dem Finger in die gewünschte Reihenfolge ziehen. Trümpfe stehen immer vorn.</small></span>
          <div id="orDrag" class="sdrag">${prefs.order.map(x => `<div class="stile" data-s="${x}">${Cards.pipSvg(x, 30)}<span>${Doko.SUITNAME[x]}</span></div>`).join('')}</div></div>
        <div class="tog"><span>Beim Solo umsortieren<small>Die Trümpfe des Solos nach vorn, schon beim Auswählen. Aus: Die Hand bleibt wie im Normalspiel sortiert.</small></span><div class="sw ${prefs.resort ? 'on' : ''}" data-k="resort"></div></div>` + items.map(([k, t, d]) => `<div class="tog"><span>${t}<small>${d}</small></span><div class="sw ${prefs[k] ? 'on' : ''}" data-k="${k}"></div></div>`).join('')
        + `<div style="display:flex;gap:4px;justify-content:center;margin-top:14px">${['hT0', 'cQ0', 'sJ0', 'dA0', 'cA0'].map(c => `<img src="${Cards.faceUrl(c)}" style="width:56px;border-radius:5px">`).join('')}</div>`;
      bindSuitDrag(sb.querySelector('#orDrag'), () => { savePrefs(); if (A.view && A.screen === 'game') renderTable(A.view); });
      sb.querySelector('#szSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; setSize(+b.dataset.s); draw(sb); };
      sb.querySelectorAll('.sw').forEach(s => s.onclick = () => {
        const k = s.dataset.k; prefs[k] = !prefs[k]; savePrefs(); Cards.setFour(prefs.four);
        draw(sb);
        if (A.view && A.screen === 'game') { for (const el of T.trick.values()) el.remove(); T.trick.clear(); renderTable(A.view); }
        else { $('#app')._html = ''; render(); }
      });
    };
    sheet('Darstellung', '', draw);
  }
  // App-Adresse per QR-Code weitergeben
  function showShare() {
    const url = location.origin + location.pathname.replace(/index\.html$/, '');
    sheet('WeDoppelkopf teilen', `<p style="text-align:center;margin-top:0">Mitspieler scannen diesen Code mit der Kamera ihres Handys und öffnen den Link.</p>
      <div class="qr">${Net.qrSvg(url, 'M')}</div>
      <p style="text-align:center;font-size:15px;word-break:break-all"><b>${esc(url)}</b></p>
      <div class="row">${navigator.share ? '<button class="btn" id="shShare">Teilen …</button>' : ''}<button class="btn" id="shCopy">Link kopieren</button></div>
      <p class="hint">Tipp: Danach die App zum Home-Bildschirm hinzufügen (Hilfe → Installation). Zum Mitspielen an einem Tisch reicht später der Tisch-Code.</p>`, sb => {
      const sh = $('#shShare', sb); if (sh) sh.onclick = () => navigator.share({ title: 'WeDoppelkopf', text: 'Doppelkopf zu viert am Handy', url }).catch(() => { });
      $('#shCopy', sb).onclick = async () => {
        try { await navigator.clipboard.writeText(url); toast('Link kopiert'); }
        catch (e) { toast(url, 4000); }
      };
    });
  }
  // Farben per Ziehen ordnen
  function bindSuitDrag(box, onChange) {
    let drag = null;
    const tiles = () => [...box.querySelectorAll('.stile')];
    box.addEventListener('pointerdown', e => {
      const el = e.target.closest('.stile'); if (!el) return;
      e.preventDefault();
      const ts = tiles(), r0 = ts[0].getBoundingClientRect(), r1 = ts[1].getBoundingClientRect();
      drag = { el, x0: e.clientX, step: r1.left - r0.left, idx: ts.indexOf(el), start: ts.indexOf(el) };
      el.classList.add('drag');
      try { el.setPointerCapture(e.pointerId); } catch (x) { }
    });
    box.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x0;
      let ni = Math.max(0, Math.min(3, Math.round(drag.start + dx / drag.step)));
      if (ni !== drag.idx) {
        const ts = tiles().filter(t => t !== drag.el);
        ts.splice(ni, 0, drag.el);
        ts.forEach(t => box.appendChild(t));
        drag.idx = ni;
      }
      drag.el.style.transform = `translateX(${dx - (drag.idx - drag.start) * drag.step}px) scale(1.08)`;
    });
    const end = () => {
      if (!drag) return;
      drag.el.classList.remove('drag'); drag.el.style.transform = '';
      const changed = drag.idx !== drag.start;
      drag = null;
      prefs.order = tiles().map(t => t.dataset.s);
      if (changed) onChange();
    };
    box.addEventListener('pointerup', end);
    box.addEventListener('pointercancel', end);
  }
  // Kontaktadresse nur als Bild (nicht als Text im Quellcode oder auf der Seite)
  function mailImage() {
    const K = [108, 107, 53, 127, 116, 110, 71, 117, 108, 107, 104, 115, 52, 119, 119, 104];
    const txt = K.slice().reverse().map(c => String.fromCharCode(c - 7)).join('');
    const c = document.createElement('canvas'), dpr = window.devicePixelRatio || 1;
    const font = '600 18px -apple-system,Segoe UI,Roboto,Arial,sans-serif';
    const x = c.getContext('2d'); x.font = font;
    const w = Math.ceil(x.measureText(txt).width) + 24, h = 40;
    c.width = w * dpr; c.height = h * dpr; c.style.width = w + 'px'; c.style.height = h + 'px';
    c.style.background = '#fffbe9'; c.style.borderRadius = '10px'; c.style.display = 'block'; c.style.margin = '6px 0';
    const y = c.getContext('2d'); y.scale(dpr, dpr); y.font = font; y.fillStyle = '#2b2100'; y.textBaseline = 'middle';
    y.fillText(txt, 12, h / 2 + 1);
    return c;
  }
  function showHelp(section) {
    sheet('Hilfe', `
      <h3>So geht's</h3>
      <p>Alle vier öffnen die App. <b>Einer</b> tippt „Tisch eröffnen“ – sein Handy ist der Tisch: es mischt, teilt aus und prüft die Züge. Die anderen tippen „Am Tisch Platz nehmen“. Der Tisch legt die Sitzordnung fest (im Uhrzeigersinn, mit ▲ verschieben) und startet das Spiel.</p>
      <p><b>Gegen den Computer:</b> „Gegen den Computer spielen“ startet sofort ein Spiel ohne Verbindung gegen Lisa, Max und Tom. Danach wählst du die Stärke 1–5; genauso beim Knopf „+ Computer als Mitspieler“ am Tisch. Stufe 1 spielt nach einfachen Faustregeln: Fehl-Asse zuerst, Partner schmieren, billig stechen, Füchse schützen. Ab Stufe 2 rechnet der Computer: Er verteilt die unbekannten Karten viele Male passend zu allem, was bisher gespielt und angesagt wurde, spielt jede Verteilung zu Ende und wählt die Karte mit dem besten Durchschnitt. Ab Stufe 3 rechnet er auch, ob sich eine Ansage oder ein Solo lohnt. Je höher die Stufe, desto mehr Verteilungen und desto länger die Bedenkzeit (Stufe 5 bis etwa 3 Sekunden). Der Computer schummelt nicht: Er sieht nur seine eigenen Karten (bei der Armut auch die getauschten). Die Stärke lässt sich im Spiel über ☰ → „Computer-Stärke ändern“ umstellen und in der Tisch-Ansicht per Tipp auf „Stufe“.</p>
      <p><b>Zu dritt oder zu zweit:</b> Am Tisch „+ Computer als Mitspieler“ tippen – der Computer übernimmt die freien Plätze, die Menschen verbinden sich wie gewohnt.</p>
      <h3>Im Spiel</h3>
      <ul><li><b>Vorbehalt:</b> Reihum sagt jeder „Gesund“ oder „Vorbehalt …“. Unter „Vorbehalt“ wählst du Solo, Hochzeit (beide Kreuz-Damen) oder – wenn eingeschaltet – Armut und Schmeißen. Beim Auswählen eines Solos sortiert sich die Hand schon passend.</li>
      <li><b>Ansagen:</b> Solange es erlaubt ist, erscheint rechts über deinen Karten ein goldener Knopf: „Re“ bzw. „Kontra“, danach „Keine 90“, „Keine 60“, „Keine 30“, „Schwarz“. Wer etwas ansagt, zeigt damit seine Partei.</li>
      <li>Wer Re oder Kontra <b>ansagt</b>, bei dem steht es danach beim Namen, mit Ausrufezeichen („Re!“, bei Absagen z. B. „Re! · Keine 90“). Was sich nur aus dem Spiel ergibt (gespielte Kreuz-Dame, eigene Partei), zeigt die App wie am echten Tisch nicht an. Wer möchte, schaltet es unter Darstellung → „Erkannte Parteien anzeigen“ ein; diese Angaben erscheinen blass und ohne Ausrufezeichen.</li>
      <li>Karte antippen hebt sie an, nochmal antippen oder nach oben wischen spielt sie. Spielbare Karten sind hell, die anderen abgedunkelt.</li>
      <li>„↺ Letzter Stich“ zeigt den letzten Stich, „Liste“ die Spielliste.</li>
      <li><b>Alle Stiche:</b> Nach dem Spiel zeigt der Knopf „Alle Stiche“ jeden Stich mit Ausspieler und Gewinner. Den Knopf hat nur das Tisch-Handy – tippt es darauf, öffnet sich die Übersicht bei allen Mitspielern.</li>
      <li>Das Tisch-Handy während des Spiels nicht sperren und die App offen lassen – es hält das Spiel zusammen. Die App hält den Bildschirm dafür wach.</li></ul>
      <h3>Verbindung</h3>
      <ul><li><b>Mit Internet</b> (empfohlen): Jeder nutzt seine mobilen Daten. Der Tisch zeigt einen Code aus 4 Zeichen und einen QR-Code. Ein gemeinsames WLAN ist nicht nötig, der Datenverbrauch ist winzig.</li>
      <li>Hat nur ein Handy Netz, macht es einen Hotspot auf. Die anderen verbinden sich damit und haben darüber Internet – dann ebenfalls „Mit Internet“ wählen.</li>
      <li><b>Ohne Internet</b>: Ein Handy macht einen Hotspot auf (auch ohne Netz), die anderen verbinden sich damit. Gekoppelt wird per QR-Code in beide Richtungen: Mitspieler scannt den Code des Tisches, dann scannt der Tisch den Antwort-Code des Mitspielers. Die App muss vorher einmal mit Internet geöffnet worden sein.</li></ul>
      <p>Bricht die Verbindung ab (z. B. Bildschirm gesperrt), verbindet sich die App mit Internet von selbst neu; ohne Netz über „Neu koppeln“. Der Spielstand bleibt auf dem Tisch-Handy erhalten, auch wenn die App dort neu gestartet wird („Tisch fortsetzen“). Kommt ein anderer Spieler mit dem Tisch-Code, übernimmt er den Platz eines fehlenden Spielers.</p>
      <h3>Installation</h3>
      <ul><li><b>iPhone:</b> Adresse in Safari öffnen → Teilen □↑ → „Zum Home-Bildschirm“ → Hinzufügen.</li>
      <li><b>Android:</b> Adresse in Chrome öffnen → ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.</li></ul>
      <h3 id="h-ds">Datenschutz</h3>
      <p>Die App speichert Namen, Regeln und Spielstand nur auf den Handys. Die Seite wird bei GitHub gehostet; dabei werden beim Aufruf technische Daten (z. B. IP-Adresse) verarbeitet. Beim Spielen „Mit Internet“ wird die Verbindung über den öffentlichen Vermittlungsdienst von PeerJS (0.peerjs.com) aufgebaut; dabei sieht dieser Dienst die IP-Adressen und den Tisch-Code. Die Spielzüge laufen danach direkt zwischen den Handys – nur wenn das im Mobilfunknetz nicht klappt, über ein Relais von PeerJS. Ohne Netz bleibt alles im Hotspot. Für das Scannen der QR-Codes wird die Kamera benutzt, die Bilder verlassen das Handy nicht.</p>
      <h3>Haftungsausschluss</h3>
      <p>Die App wird ohne Gewähr bereitgestellt. Für Fehler, Ausfälle oder falsch berechnete Spielstände wird keine Haftung übernommen. Kein Spiel um Geld.</p>
      <h3 id="h-about">Über diese App</h3>
      <p>WeDoppelkopf – private, kostenlose App ohne Werbung, Spenden oder Verkauf.</p>
      <p><b>Kontakt und Rückmeldungen</b> per E-Mail:</p>
      <div id="mailBox"><button class="btn small" id="mailShow">E-Mail-Adresse anzeigen</button></div>
      <p class="hint">Die Adresse wird nur als Bild angezeigt, damit Spam-Programme sie nicht finden. Bitte abtippen.</p>
      <h3>Lizenzen</h3>
      <p>WeDoppelkopf – © 2026 app-laden – ist freie Software unter der GNU General Public License, Version 3 oder später (GPL-3.0-or-later): Nutzung, Weitergabe und Änderung sind erlaubt; veränderte Fassungen müssen wieder unter der GPL mit Quellcode weitergegeben werden. Ohne jede Gewähr. Der vollständige Text liegt in der Datei LICENSE in der Ablage github.com/app-laden/wedoppelkopf.</p>
      <p>Verwendet: PeerJS (MIT, © Michelle Bu und Eric Zhang), qrcode-generator (MIT, © Kazuhiko Arase), jsQR (Apache License 2.0, github.com/cozmo/jsQR). Deren Lizenztexte stehen in THIRD-PARTY-LICENSES.txt.</p>
      <p class="hint">Version ${VERSION}</p>`,
      sb => {
        if (section === 'about') { const e = $('#h-about', sb); if (e) e.scrollIntoView(); }
        $('#mailShow', sb).onclick = () => { $('#mailBox', sb).innerHTML = ''; $('#mailBox', sb).appendChild(mailImage()); };
      });
  }

  // ---------- Bildschirm wach halten ----------
  let wake = null;
  async function requestWake() { try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) { } }
  function releaseWake() { try { if (wake) wake.release(); } catch (e) { } wake = null; }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (A.screen === 'game') { requestWake(); setTimeout(relayout, 250); }
    if (C && C.mode !== 'offline') {
      if (!C.link) clientConnect();
      else if (C.last && Date.now() - C.last > 8000) clientReconnect();
    }
    if (H && H.mode === 'internet' && H.peer && (H.peer.disconnected || H.peer.destroyed)) hostOpenPeer(H.code);
  });
  let rsT;
  function relayout() {
    if (A.screen === 'game' && A.view && T.built) {
      T.resized = true;
      for (const el of T.trick.values()) el.remove(); T.trick.clear();
      T.panelSig = '';
      renderTable(A.view);
    }
  }
  const SIZES = ['normal', 'groß', 'sehr groß'];
  function setSize(n) {
    prefs.size = ((n % 3) + 3) % 3; savePrefs(); relayout();
  }
  window.addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(relayout, 150); });
  window.addEventListener('orientationchange', () => { clearTimeout(rsT); rsT = setTimeout(relayout, 300); });
  window.addEventListener('pageshow', () => setTimeout(relayout, 200));

  // ---------- Update (Service Worker) ----------
  if ('serviceWorker' in navigator && !TEST && location.protocol === 'https:') {
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading) return; reloading = true; location.reload(); });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      const show = w => { const u = $('#upd'); u.style.display = 'block'; u.onclick = () => { u.textContent = 'Lade …'; w.postMessage('skip'); }; };
      if (reg.waiting && navigator.serviceWorker.controller) show(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing; if (!nw) return;
        nw.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) show(nw); });
      });
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => { }); });
    }).catch(() => { });
  }

  // ---------- Start ----------
  if (/#t=[A-Za-z0-9]{4}/.test(location.hash) && !TEST) A.screen = 'join';
  render();
  window.__doko = { A, get H() { return H; }, get C() { return C; }, T, act, refresh: () => hostBroadcast() };
})();
