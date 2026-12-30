/* Moza Party — watch party: host streams a local file over WebRTC, everyone watches in sync. */
(function () {
  'use strict';

  /* ---------------- refs ---------------- */
  const $ = (s, r) => (r || document).querySelector(s);
  const home = $('#screen-home');
  const room = $('#screen-room');
  const statusPill = $('#statusPill');
  const statusText = $('#statusText');
  const roomCodeEl = $('#roomCode');
  const stage = $('#stage');
  const hostVideo = $('#hostVideo');
  const guestVideo = $('#guestVideo');
  const stageHint = $('#stageHint');
  const hintTitle = $('#hintTitle');
  const hintText = $('#hintText');
  const tapCover = $('#tapCover');
  const subLayer = $('#subLayer');
  const toastEl = $('#toast');
  const hostControls = $('#hostControls');
  const guestControls = $('#guestControls');
  const pickRow = $('#pickRow');
  const transport = $('#transport');
  const fileInput = $('#fileInput');
  const btnPlay = $('#btnPlay');
  const seek = $('#seek');
  const timeLabel = $('#timeLabel');
  const guestSeek = $('#guestSeek');
  const guestTime = $('#guestTime');
  const guestLag = $('#guestLag');
  const msgs = $('#msgs');
  const chatForm = $('#chatForm');
  const chatInput = $('#chatInput');
  const latencyText = $('#latencyText');
  const floaters = $('#floaters');
  const inviteCard = $('#inviteCard');
  const inviteCode = $('#inviteCode');
  const clubsScreen = $('#screen-clubs');
  const clubScreen = $('#screen-club');

  /* ---------------- constants ---------------- */
  const PREFIX = 'sahrax7-';
  const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const LANG_NAMES = { ara: 'Arabic', eng: 'English', fre: 'French', tur: 'Turkish', spa: 'Spanish', ger: 'German', ita: 'Italian' };
  /* ICE: STUN first, TURN appended at runtime from /api/turn (empty until a free TURN
     service is configured on the server). ICE still prefers a direct route and only relays
     when no direct path can be found; the room's Info tab reports which path was used. */
  const BASE_ICE = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];
  const TURN_FALLBACK = [];
  let turnReady = null;

  function loadTurnServers() {
    if (turnReady) return turnReady;
    turnReady = fetch('/api/turn')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (j && Array.isArray(j.iceServers) && j.iceServers.length) {
          j.iceServers.forEach(function (s) { TURN_FALLBACK.push(s); });
          S.turnProvider = j.provider || 'turn';
        }
        return TURN_FALLBACK.length > 0;
      })
      .catch(function () { return false; });
    return turnReady;
  }
  function iceServers() { return BASE_ICE.concat(TURN_FALLBACK); }
  function peerOpts() {
    return {
      debug: 0,
      config: { iceServers: iceServers(), iceTransportPolicy: 'all', sdpSemantics: 'unified-plan' }
    };
  }
  function withTurn(fn) {
    const cap = new Promise(function (res) { setTimeout(res, 2500); });
    Promise.race([loadTurnServers(), cap]).then(fn, fn);
  }

  /* ---------------- state ---------------- */
  const S = {
    role: null,            // 'host' | 'guest'
    code: '',
    peer: null,
    conns: new Map(),       // peerId -> { conn, call, name, rtt }  (host: every guest, guest: the host)
    hostId: '',
    stream: null,
    myId: '',
    myName: '',
    connected: false,
    hostOnline: false,
    mode: 'file',          // 'file' | 'screen'
    screenStart: 0,
    cues: [],
    subName: '',
    subsOn: true,
    subOffset: 0,
    hostPlaying: false,
    hostTime: 0,
    hostAt: 0,
    hostDur: 0,
    clockOffset: 0,
    rtt: 0,
    pings: [],
    stallTicks: 0,
    lastGuestTime: 0,
    reconnectTimer: null,
    retries: 0,
    full: false,
    subParts: null,
    subPartCount: 0,
    lastCue: null,
    searchResults: [],
    subResults: [],
    pickedTitle: null
  };

  const ICONS = {
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20.3S4.6 15.9 4.6 10.7A4 4 0 0 1 12 8.4a4 4 0 0 1 7.4 2.3c0 5.2-7.4 9.6-7.4 9.6z" fill="currentColor"/></svg>',
    laugh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M8.2 13.7c.8 1.6 2.2 2.4 3.8 2.4s3-.8 3.8-2.4"/><path d="M9.2 9.6h.01M14.8 9.6h.01" stroke-width="2.2"/></svg>',
    wow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><circle cx="9.2" cy="9.8" r=".9" fill="currentColor" stroke="none"/><circle cx="14.8" cy="9.8" r=".9" fill="currentColor" stroke="none"/><circle cx="12" cy="15" r="2.1"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M12 4l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4L4.2 9.7l5.4-.8z"/></svg>'
  };
  const REACT_LABELS = { heart: 'Heart', laugh: 'Laugh', wow: 'Wow', fire: 'Fire', star: 'Star' };

  /* ---------------- tiny helpers ---------------- */
  function now() { return Date.now(); }
  function rnd(n) {
    const a = new Uint32Array(n);
    (window.crypto || window.msCrypto).getRandomValues(a);
    let s = '';
    for (let i = 0; i < n; i++) s += ALPHA[a[i] % ALPHA.length];
    return s;
  }
  function fmt(t) {
    if (!isFinite(t) || t < 0) t = 0;
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
  }
  let toastTimer = null;
  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), ms || 3200);
  }
  function setStatus(text, kind) {
    if (!text) { statusPill.classList.add('hidden'); return; }
    statusPill.classList.remove('hidden', 'ok', 'wait', 'bad');
    statusPill.classList.add(kind || 'wait');
    statusText.textContent = text;
  }
  function showHint(title, text) {
    hintTitle.textContent = title;
    hintText.textContent = text || '';
    stageHint.classList.remove('hidden');
  }
  function hideHint() { stageHint.classList.add('hidden'); }
  function sysMsg(text) {
    const d = document.createElement('div');
    d.className = 'sys';
    d.textContent = text;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
  }
  function chatMsg(who, text, mine, initial) {
    const row = document.createElement('div');
    row.className = 'row-msg' + (mine ? ' me' : '');
    const av = document.createElement('div');
    av.className = 'av';
    av.textContent = initial || (mine ? 'Y' : 'G');
    av.title = who;
    const b = document.createElement('div');
    b.className = 'bubble';
    b.textContent = text;
    row.appendChild(av);
    row.appendChild(b);
    msgs.appendChild(row);
    msgs.scrollTop = msgs.scrollHeight;
  }
  function floatReaction(name, mine) {
    if (!ICONS[name]) return;
    const d = document.createElement('div');
    d.className = 'floater';
    d.innerHTML = ICONS[name];
    d.style.left = (14 + Math.random() * 66) + '%';
    floaters.appendChild(d);
    setTimeout(function () { d.remove(); }, 2500);
  }
  function buildReactBar() {
    const bar = $('#reactbar');
    Object.keys(ICONS).forEach(function (name) {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-react', name);
      b.setAttribute('aria-label', REACT_LABELS[name] || name);
      b.innerHTML = ICONS[name];
      b.addEventListener('click', function () {
        floatReaction(name, true);
        send({ k: 'react', e: name });
      });
      bar.appendChild(b);
    });
  }
  function setLatency(sec) {
    if (!isFinite(sec)) { latencyText.textContent = '—'; return; }
    latencyText.textContent = sec.toFixed(1) + 's';
  }
  function inviteUrl() {
    return location.origin + location.pathname + '#/room/' + S.code;
  }
  function updateInvite() {
    if (!inviteCard) return;
    if (S.role !== 'host') { inviteCard.classList.add('hidden'); return; }
    inviteCode.textContent = S.code;
    inviteCard.classList.toggle('hidden', S.conns.size > 0);
  }

  /* ---------------- routing ---------------- */
  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    let m = h.match(/^room\/([A-Za-z0-9]{3,8})(?:\/(host))?$/);
    if (m) return { screen: 'room', code: m[1].toUpperCase(), host: m[2] === 'host' };
    m = h.match(/^club\/([A-Za-z0-9]{3,8})$/);
    if (m) return { screen: 'club', code: m[1].toUpperCase() };
    if (/^clubs\/?$/.test(h)) return { screen: 'clubs' };
    return { screen: 'home' };
  }

  function route() {
    const r = parseRoute();
    const brandBar = $('#homeTop');
    const isRoom = r.screen === 'room';
    home.classList.toggle('hidden', r.screen !== 'home');
    clubsScreen.classList.toggle('hidden', r.screen !== 'clubs');
    clubScreen.classList.toggle('hidden', r.screen !== 'club');
    room.classList.toggle('hidden', !isRoom);
    if (brandBar) brandBar.classList.toggle('hidden', r.screen !== 'home');
    if (!isRoom) {
      teardown();
      setStatus('');
      if (r.screen === 'clubs') renderClubs();
      if (r.screen === 'club') openClub(r.code);
      return;
    }
    if (S.code !== r.code || S.role !== (r.host ? 'host' : 'guest')) {
      teardown();
      S.code = r.code;
      S.role = r.host ? 'host' : 'guest';
      roomCodeEl.textContent = r.code;
      enterRoom();
    }
  }
  window.addEventListener('hashchange', route);

  function teardown() {
    clearTimeout(S.reconnectTimer);
    S.conns.forEach(function (e) {
      try { if (e.conn) e.conn.close(); } catch (er) { }
      try { if (e.call) e.call.close(); } catch (er) { }
    });
    S.conns.clear();
    S.hostId = '';
    if (S.peer) { try { S.peer.destroy(); } catch (e) { } }
    S.peer = null;
    S.connected = false;
    S.hostOnline = false;
    S.retries = 0;
    S.full = false;
    S.stream = null;
    S.cues = [];
    S.lastCue = null;
    if (S.role === 'host') { hostVideo.pause(); hostVideo.removeAttribute('src'); hostVideo.srcObject = null; }
    else { guestVideo.srcObject = null; }
  }

  /* ---------------- home ---------------- */
  $('#btnCreate').addEventListener('click', function () {
    location.hash = '#/room/' + rnd(5) + '/host';
  });
  $('#btnJoin').addEventListener('click', joinFromInput);
  $('#btnClubs').addEventListener('click', function () { location.hash = '#/clubs'; });
  $('#codeInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') joinFromInput(); });
  function joinFromInput() {
    const v = ($('#codeInput').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (v.length < 3) { $('#codeInput').focus(); return; }
    location.hash = '#/room/' + v;
  }

  /* ---------------- peer wiring ---------------- */
  function enterRoom() {
    msgs.innerHTML = '';
    subLayer.innerHTML = '';
    S.cues = []; S.lastCue = null; S.subParts = null;
    S.subOffset = 0; $('#offRange').value = 0; $('#offLabel').textContent = '0.0s';
    hostControls.classList.toggle('hidden', S.role !== 'host');
    guestControls.classList.toggle('hidden', S.role !== 'guest');
    hostVideo.classList.toggle('hidden', S.role !== 'host');
    guestVideo.classList.toggle('hidden', S.role !== 'guest');
    pickRow.classList.remove('hidden');
    transport.style.display = 'none';
    S.mode = 'file';

    if (S.role === 'host') {
      updateInvite();
      showHint('Room ready', 'Send the code to your friend, then pick the film.');
      setStatus('Waiting', 'wait');
      startHost();
    } else {
      showHint('Connecting', 'Connecting to the host.');
      setStatus('Connecting', 'wait');
      startGuest();
    }
  }

  function startHost() {
    withTurn(startHostNow);
  }

  function startHostNow() {
    const id = PREFIX + S.code;
    S.myId = id;
    let peer;
    try { peer = new window.Peer(id, peerOpts()); }
    catch (e) { setStatus('Browser not supported', 'bad'); showHint('Browser not supported', 'Try a recent Chrome or Safari.'); return; }
    S.iceServers = iceServers();
    S.peer = peer;

    peer.on('open', function () {
      setStatus('Waiting', 'wait');
      sysMsg('Room ready · ' + S.code);
    });
    peer.on('connection', function (c) { attachConn(c); });
    peer.on('call', onIncomingCall);
    peer.on('disconnected', function () {
      setStatus('Reconnecting', 'bad');
      try { peer.reconnect(); } catch (e) { }
    });
    peer.on('error', function (err) {
      if (err && err.type === 'unavailable-id') {
        const newCode = rnd(5);
        toast('That code is taken, here is a new one: ' + newCode, 5000);
        S.code = newCode;
        roomCodeEl.textContent = newCode;
        try { peer.destroy(); } catch (e) { }
        history.replaceState(null, '', '#/room/' + newCode + '/host');
        startHost();
        return;
      }
      if (err && (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error')) {
        setStatus('Signalling server not answering, retrying…', 'bad');
        setTimeout(function () { try { peer.reconnect(); } catch (e) { } }, 3000);
        return;
      }
      if (err && err.type === 'peer-unavailable') return;
      console.warn('peer error', err);
    });
  }

  function startGuest() {
    withTurn(startGuestNow);
  }

  function startGuestNow() {
    let peer;
    try { peer = new window.Peer(null, peerOpts()); }
    catch (e) { setStatus('Browser not supported', 'bad'); return; }
    S.iceServers = iceServers();
    S.peer = peer;

    peer.on('open', function (id) {
      S.myId = id;
      connectToHost();
    });
    peer.on('call', onIncomingCall);
    peer.on('disconnected', function () {
      setStatus('Reconnecting', 'bad');
      try { peer.reconnect(); } catch (e) { }
    });
    peer.on('error', function (err) {
      if (err && err.type === 'peer-unavailable') {
        S.retries++;
        if (S.retries <= 6) {
          setStatus('Connecting', 'wait');
          showHint('No room with that code', 'Check the code, or the host has not opened the page yet.');
          scheduleReconnect(1500 + S.retries * 1200);
        } else {
          setStatus('No room with that code', 'bad');
          showHint('No room with that code', 'Check the code, and that the host has the page open.');
        }
        return;
      }
      if (err && (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error')) {
        setStatus('Signalling server not answering, retrying…', 'bad');
        setTimeout(function () { try { peer.reconnect(); } catch (e) { } }, 3000);
        return;
      }
      console.warn('peer error', err);
    });
  }

  function connectToHost() {
    if (!S.peer || !S.peer.open) { scheduleReconnect(2000); return; }
    const hostId = PREFIX + S.code;
    S.hostId = hostId;
    const e = S.conns.get(hostId);
    if (e && e.conn && e.conn.open) return;
    let c;
    try { c = S.peer.connect(hostId, { reliable: true, serialization: 'json' }); }
    catch (er) { scheduleReconnect(2500); return; }
    attachConn(c);
    setTimeout(function () {
      if (!S.connected) { try { c.close(); } catch (er) { } scheduleReconnect(3000); }
    }, 12000);
  }

  function scheduleReconnect(delay) {
    clearTimeout(S.reconnectTimer);
    S.reconnectTimer = setTimeout(function () {
      if (S.role === 'guest' && !S.connected) connectToHost();
    }, delay || 2500);
  }

  function attachConn(c) {
    const id = c.peer;
    const prev = S.conns.get(id);
    if (prev && prev.conn && prev.conn !== c) { try { prev.conn.close(); } catch (e) { } }
    const entry = { conn: c, call: prev ? prev.call : null, name: '', rtt: 0 };
    S.conns.set(id, entry);
    if (S.role === 'guest') S.hostId = id;

    c.on('open', function () {
      S.connected = true;
      S.retries = 0;
      setStatus(S.role === 'host' && S.conns.size > 1 ? 'Connected · ' + S.conns.size : 'Connected', 'ok');
      hideHint();
      if (S.role === 'host') {
        sendTo(id, { k: 'hello', role: 'host' });
        updateInvite();
        if (VOICE.on) callVoicePeer(id);
        if (S.stream) callPeer(id);
        const st = statePayload();
        if (st) sendTo(id, st);
        if (S.cues.length) sendSubsTo(id, S.cues, S.subName);
        if (S.subsOn === false) sendTo(id, { k: 'subToggle', v: false });
      } else {
        sysMsg('You are in the room');
        showHint('Connected', 'Waiting for the host to start the film.');
        send({ k: 'hello', role: 'guest', name: myName() });
        send({ k: 'ping', c: now() });
      }
    });
    c.on('data', function (d) { handleData(d, id); });
    c.on('close', function () {
      if (S.conns.get(id) !== entry) return;
      S.conns.delete(id);
      if (S.role === 'host') {
        if (entry.call) { try { entry.call.close(); } catch (e) { } }
        S.connected = S.conns.size > 0;
        if (S.connected) setStatus('Connected · ' + S.conns.size, 'ok');
        else {
          setStatus('Waiting', 'wait');
          if (S.mode === 'file' && hostVideo.src) hostVideo.pause();
        }
        sysMsg((entry.name || 'Guest') + ' left the room.');
        updateInvite();
        const vc = VOICE.calls.get(id);
        if (vc) { try { vc.close(); } catch (e) { } VOICE.calls.delete(id); }
        dropRemoteAudio(id);
      } else {
        S.connected = false;
        setStatus('Reconnecting', 'bad');
        showHint('Connection lost', 'Trying to reconnect…');
        scheduleReconnect(2000);
      }
    });
    c.on('error', function (e) { console.warn('conn error', e); });
  }

  function send(obj) {
    if (S.role === 'host') return broadcast(obj);
    return sendTo(S.hostId, obj);
  }
  function sendTo(id, obj) {
    const e = S.conns.get(id);
    if (e && e.conn && e.conn.open) {
      try { e.conn.send(obj); return true; } catch (er) { return false; }
    }
    return false;
  }
  function broadcast(obj, exceptId) {
    let any = false;
    S.conns.forEach(function (e, id) {
      if (id === exceptId) return;
      if (e.conn && e.conn.open) { try { e.conn.send(obj); any = true; } catch (er) { } }
    });
    return any;
  }
  function peerName(id) {
    const e = S.conns.get(id);
    return (e && e.name) || 'Guest';
  }
  function myName() {
    if (S.myName) return S.myName;
    try { S.myName = localStorage.getItem('mp.name') || ''; } catch (e) { }
    return S.myName;
  }

  /* ---------------- data channel ---------------- */
  function handleData(m, fromId) {
    if (!m || typeof m !== 'object') return;
    switch (m.k) {
      case 'hello': {
        const e = S.conns.get(fromId);
        if (e && m.name) e.name = String(m.name).slice(0, 24);
        S.hostOnline = true;
        if (S.role === 'host') {
          sysMsg((e && e.name ? e.name : 'Someone') + ' joined the room.');
          if (S.stream) callPeer(fromId);
          const st = statePayload();
          if (st) sendTo(fromId, st);
          if (S.cues.length) sendSubsTo(fromId, S.cues, S.subName);
          if (!S.subsOn) sendTo(fromId, { k: 'subToggle', v: false });
        }
        break;
      }

      case 'state':
        S.hostPlaying = !!m.p;
        S.hostTime = +m.t || 0;
        S.hostAt = +m.at || now();
        S.hostDur = +m.d || 0;
        S.mode = m.m === 'screen' ? 'screen' : 'file';
        if (S.mode === 'screen') S.screenStart = m.at - S.hostTime * 1000;
        updateGuestUi();
        break;

      case 'ping':
        sendTo(fromId, { k: 'pong', c: m.c, s: now() });
        break;

      case 'pong':
        var rtt = now() - m.c;
        S.rtt = rtt;
        S.pings.push({ off: m.s + rtt / 2 - now(), rtt: rtt });
        if (S.pings.length > 6) S.pings.shift();
        var best = S.pings.slice().sort(function (a, b) { return a.rtt - b.rtt; })[0];
        S.clockOffset = best.off;
        setLatency(rtt / 2000);
        if (S.role === 'guest') send({ k: 'rtt', v: rtt / 2000 });
        updateGuestUi();
        break;

      case 'chat': {
        const who = m.from === 'host' ? 'Host' : String(m.name || peerName(fromId)).slice(0, 24);
        const text = String(m.text || '').slice(0, 500);
        chatMsg(who, text, false, who.slice(0, 1));
        if (S.role === 'host') broadcast({ k: 'chat', from: 'guest', name: who, text: text }, fromId);
        break;
      }

      case 'react':
        floatReaction(String(m.e || 'heart'), false);
        if (S.role === 'host') broadcast({ k: 'react', e: m.e }, fromId);
        break;

      case 'rtt': {
        const e = S.conns.get(fromId);
        if (e) e.rtt = +m.v || 0;
        let mx = 0;
        S.conns.forEach(function (x) { if (x.rtt > mx) mx = x.rtt; });
        setLatency(mx);
        break;
      }

      case 'seekReq':
        if (S.role === 'host' && S.mode === 'file' && hostVideo.duration) {
          hostVideo.currentTime = Math.max(0, Math.min(hostVideo.duration - 0.5, m.t));
          hostBroadcastState();
        }
        break;

      case 'subsStart':
        S.subParts = []; S.subPartCount = m.n || 1; S.subName = m.name || '';
        break;

      case 'subsPart':
        if (!S.subParts) S.subParts = [];
        S.subParts[m.i] = m.d;
        break;

      case 'subsEnd':
        if (S.subParts) {
          try {
            var payload = JSON.parse(S.subParts.join(''));
            applyCues(payload.cues || [], payload.name || '', false);
            toast('Subtitle loaded: ' + (payload.name || ''));
          } catch (e) { console.warn('subs parse', e); }
          S.subParts = null;
        }
        break;

      case 'subOff':
        S.subOffset = +m.v || 0;
        syncOffsetUi();
        if (S.role === 'host') broadcast({ k: 'subOff', v: S.subOffset }, fromId);
        break;

      case 'subToggle':
        S.subsOn = !!m.v;
        $('#subOn').checked = S.subsOn;
        if (!S.subsOn) { subLayer.innerHTML = ''; S.lastCue = null; }
        if (S.role === 'host') broadcast({ k: 'subToggle', v: S.subsOn }, fromId);
        break;

      case 'bye':
        if (S.role === 'guest') {
          S.connected = false;
          setStatus('The other side left', 'wait');
        }
        break;
    }
  }

  /* ---------------- calls: video and voice ---------------- */
  function onIncomingCall(call) {
    const meta = call.metadata || {};
    if (meta.kind === 'voice') {
      call.answer();
      call.on('stream', function (stream) { attachRemoteAudio(call.peer, stream); });
      call.on('close', function () { dropRemoteAudio(call.peer); });
      call.on('error', function (e) { console.warn('voice call error', e); });
      return;
    }
    const entry = S.conns.get(call.peer);
    if (entry) entry.call = call;
    call.answer();
    call.on('stream', function (stream) {
      attachGuestStream(stream);
      setTimeout(function () { detectPath(call.peerConnection); }, 2500);
    });
    call.on('close', function () { if (S.connected) setStatus('Stream stopped, retrying…', 'bad'); });
  }

  /* ---------------- voice ---------------- */
  const VOICE = { stream: null, on: false, muted: false, calls: new Map(), audios: new Map() };

  function setVoiceUi() {
    const btn = $('#btnVoice');
    if (!btn) return;
    btn.classList.toggle('on', VOICE.on);
    btn.setAttribute('aria-pressed', VOICE.on ? 'true' : 'false');
    $('#voiceLabel').textContent = VOICE.on ? 'On air' : 'Talk';
    $('#btnMute').classList.toggle('hidden', !VOICE.on);
    $('#btnMute').classList.toggle('muted', VOICE.muted);
    $('#voiceState').textContent = !VOICE.on ? 'Off' : (VOICE.muted ? 'Muted' : 'Mic on');
  }

  function attachRemoteAudio(id, stream) {
    let el = VOICE.audios.get(id);
    if (!el) {
      el = document.createElement('audio');
      el.autoplay = true;
      el.setAttribute('playsinline', '');
      el.className = 'remote-audio';
      document.body.appendChild(el);
      VOICE.audios.set(id, el);
    }
    el.srcObject = stream;
    el.play().catch(function () { });
  }
  function dropRemoteAudio(id) {
    const el = VOICE.audios.get(id);
    if (el) { el.srcObject = null; el.remove(); VOICE.audios.delete(id); }
  }

  function callVoicePeer(id) {
    if (!VOICE.stream || !S.peer || !S.peer.open) return;
    const cur = VOICE.calls.get(id);
    if (cur) { try { cur.close(); } catch (e) { } }
    try {
      const call = S.peer.call(id, VOICE.stream, { metadata: { kind: 'voice' } });
      VOICE.calls.set(id, call);
      call.on('close', function () { if (VOICE.calls.get(id) === call) VOICE.calls.delete(id); });
      call.on('error', function (e) { console.warn('voice call error', e); });
    } catch (e) { console.warn('voice call failed', e); }
  }

  function startVoice() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('This browser cannot use the microphone.');
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      .then(function (stream) {
        VOICE.stream = stream;
        VOICE.on = true;
        VOICE.muted = false;
        setVoiceUi();
        S.conns.forEach(function (e, id) { callVoicePeer(id); });
        sysMsg('Mic on. You are on air.');
      })
      .catch(function (err) {
        VOICE.on = false;
        VOICE.stream = null;
        setVoiceUi();
        toast(err && err.name === 'NotAllowedError'
          ? 'Microphone blocked. Allow it in the browser and press Talk again.'
          : 'Could not start the microphone.');
      });
  }

  function stopVoice() {
    if (VOICE.stream) VOICE.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } });
    VOICE.stream = null;
    VOICE.on = false;
    VOICE.muted = false;
    VOICE.calls.forEach(function (c) { try { c.close(); } catch (e) { } });
    VOICE.calls.clear();
    Array.from(VOICE.audios.keys()).forEach(dropRemoteAudio);
    setVoiceUi();
    sysMsg('Mic off.');
  }

  function toggleMute() {
    if (!VOICE.stream) return;
    VOICE.muted = !VOICE.muted;
    VOICE.stream.getAudioTracks().forEach(function (t) { t.enabled = !VOICE.muted; });
    setVoiceUi();
  }

  $('#btnVoice').addEventListener('click', function () { if (VOICE.on) stopVoice(); else startVoice(); });
  $('#btnMute').addEventListener('click', toggleMute);
  setVoiceUi();

  /* ---------------- connection path (direct or TURN) ---------------- */
  function detectPath(pc) {
    if (!pc || !pc.getStats) return;
    pc.getStats(null).then(function (stats) {
      let pair = null;
      const cands = {};
      stats.forEach(function (r) {
        if (r.type === 'candidate-pair' && (r.selected || r.state === 'succeeded' || r.nominated)) {
          if (!pair || r.selected) pair = r;
        }
        if (r.type === 'local-candidate' || r.type === 'remote-candidate') cands[r.id] = r;
      });
      if (!pair) return;
      const l = cands[pair.localCandidateId];
      const rm = cands[pair.remoteCandidateId];
      const relay = (l && l.candidateType === 'relay') || (rm && rm.candidateType === 'relay');
      S.path = relay ? 'relay' : 'direct';
      const el = $('#connPath');
      if (el) el.textContent = relay ? 'Relayed through TURN' : 'Direct peer to peer';
      try { console.log('[moza] connection path:', S.path); } catch (e) { }
    }).catch(function () { });
  }

  /* ---------------- host media ---------------- */
  $('#btnPick').addEventListener('click', function () { fileInput.click(); });
  fileInput.addEventListener('change', function () {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    hostFile(f);
  });

  function hostFile(file) {
    S.mode = 'file';
    guestVideo.classList.add('hidden');
    hostVideo.classList.remove('hidden');
    hostVideo.srcObject = null;
    hostVideo.src = URL.createObjectURL(file);
    hostVideo.load();
    hideHint();
    transport.style.display = '';
    pickRow.classList.add('hidden');
    hostVideo.play().catch(function () { });
    hostVideo.onloadedmetadata = function () {
      timeLabel.textContent = '0:00 / ' + fmt(hostVideo.duration);
      startCapture();
    };
    setTimeout(startCapture, 1200);
    sysMsg('Playing: ' + file.name);
  }

  function startCapture() {
    if (S.stream) return;
    const v = hostVideo;
    let cs = null;
    try { cs = v.captureStream ? v.captureStream(30) : (v.mozCaptureStream ? v.mozCaptureStream(30) : null); } catch (e) { cs = null; }
    if (!cs) {
      toast('This device cannot share video from a file. Use "Share a tab".', 6000);
      return;
    }
    S.stream = cs;
    if (S.conns.size) callGuests();
  }

  $('#btnShareTab').addEventListener('click', function () {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      toast('This browser cannot share a screen. Pick a file instead.');
      return;
    }
    navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true }).then(function (stream) {
      S.mode = 'screen';
      S.screenStart = now();
      S.stream = stream;
      hostVideo.src = '';
      hostVideo.srcObject = stream;
      hostVideo.muted = true;
      hostVideo.classList.remove('hidden');
      hideHint();
      pickRow.classList.add('hidden');
      transport.style.display = 'none';
      stream.getVideoTracks()[0].addEventListener('ended', function () {
        toast('Screen share stopped.');
        S.stream = null;
        S.conns.forEach(function (e) {
          if (e.call) { try { e.call.close(); } catch (er) { } e.call = null; }
        });
      });
      if (S.conns.size) callGuests();
      hostBroadcastState();
      sysMsg('Sharing a tab');
    }).catch(function () { toast('Screen share cancelled.'); });
  });

  function callPeer(id) {
    const e = S.conns.get(id);
    if (!e || !S.peer || !S.peer.open || !S.stream) return;
    if (e.call) { try { e.call.close(); } catch (er) { } }
    try {
      const call = S.peer.call(id, S.stream);
      e.call = call;
      setTimeout(function () { detectPath(call.peerConnection); }, 3000);
      call.on('close', function () { if (e.call === call) e.call = null; });
      call.on('error', function (er) { console.warn('call error', er); });
    } catch (er) { console.warn('call failed', er); }
  }
  function callGuests() {
    S.conns.forEach(function (e, id) { callPeer(id); });
  }

  /* host transport */
  hostVideo.addEventListener('play', hostBroadcastState);
  hostVideo.addEventListener('pause', hostBroadcastState);
  hostVideo.addEventListener('seeked', hostBroadcastState);
  hostVideo.addEventListener('ratechange', hostBroadcastState);
  hostVideo.addEventListener('timeupdate', function () {
    if (S.role !== 'host' || S.mode !== 'file') return;
    const d = hostVideo.duration || 0;
    if (d) seek.value = String(Math.round((hostVideo.currentTime / d) * 1000));
    timeLabel.textContent = fmt(hostVideo.currentTime) + ' / ' + fmt(d);
  });

  btnPlay.addEventListener('click', function () {
    if (hostVideo.paused) hostVideo.play().catch(function () { }); else hostVideo.pause();
    setTimeout(hostBroadcastState, 60);
  });
  seek.addEventListener('input', function () {
    if (!hostVideo.duration) return;
    hostVideo.currentTime = (Number(seek.value) / 1000) * hostVideo.duration;
  });
  seek.addEventListener('change', hostBroadcastState);
  $('#btnFs').addEventListener('click', function () {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (stage.requestFullscreen) stage.requestFullscreen();
  });

  function statePayload() {
    const v = hostVideo;
    let playing, t, d;
    if (S.mode === 'screen') {
      playing = true; t = (now() - S.screenStart) / 1000; d = 0;
    } else {
      if (!v.src && !v.srcObject) return null;
      playing = !v.paused && !v.ended; t = v.currentTime || 0; d = v.duration || 0;
    }
    return { k: 'state', p: playing, t: t, d: d, at: now(), m: S.mode };
  }
  function hostBroadcastState() {
    if (S.role !== 'host' || !S.conns.size) return;
    const p = statePayload();
    if (p) broadcast(p);
  }
  setInterval(function () {
    if (S.role === 'host' && S.conns.size) hostBroadcastState();
  }, 1000);

  /* ---------------- guest media ---------------- */
  function attachGuestStream(stream) {
    guestVideo.classList.remove('hidden');
    hostVideo.classList.add('hidden');
    guestVideo.srcObject = stream;
    guestControls.classList.remove('hidden');
    hideHint();
    guestVideo.play().then(function () { tapCover.classList.add('hidden'); })
      .catch(function () { tapCover.classList.remove('hidden'); });
    S.lastGuestTime = 0;
    S.stallTicks = 0;
  }

  tapCover.addEventListener('click', function () {
    guestVideo.play().then(function () { tapCover.classList.add('hidden'); })
      .catch(function () { toast('The browser blocked playback. Tap again.'); });
  });

  guestVideo.addEventListener('playing', function () { tapCover.classList.add('hidden'); });
  guestVideo.addEventListener('waiting', function () { S.stallTicks = 0; });

  $('#btnResync').addEventListener('click', function () { resyncGuest(true); });
  guestSeek.addEventListener('change', function () {
    const t = (Number(guestSeek.value) / 1000) * (S.hostDur || 0);
    send({ k: 'seekReq', t: t });
    toast('Asked the host to seek.');
  });

  function resyncGuest(showToast) {
    const v = guestVideo;
    if (!v.srcObject) return;
    const s = v.srcObject;
    v.srcObject = null;
    v.srcObject = s;
    v.play().catch(function () { });
    S.stallTicks = 0;
    S.lastGuestTime = 0;
    if (showToast) toast('Re-syncing…');
  }

  function estimatedHostTime() {
    if (S.role === 'host') {
      if (S.mode === 'screen') return (now() - S.screenStart) / 1000;
      return hostVideo.currentTime || 0;
    }
    const hostNow = now() + S.clockOffset;
    const base = S.hostTime + (S.hostPlaying ? (hostNow - S.hostAt) / 1000 : 0);
    return Math.max(0, base);
  }

  function updateGuestUi() {
    if (S.role !== 'guest') return;
    const t = estimatedHostTime();
    if (S.hostDur) {
      guestSeek.value = String(Math.round(Math.min(1, t / S.hostDur) * 1000));
      guestTime.textContent = fmt(t) + ' / ' + fmt(S.hostDur);
    } else {
      guestTime.textContent = fmt(t);
    }
    const lag = S.rtt ? (S.rtt / 2 / 1000).toFixed(1) : '—';
    guestLag.textContent = S.hostPlaying ? 'lag ' + lag + 's' : 'paused at ' + fmt(t);
  }

  /* guest stall watchdog */
  setInterval(function () {
    if (S.role !== 'guest' || !S.connected || !guestVideo.srcObject) return;
    const v = guestVideo;
    if (!S.hostPlaying) { S.stallTicks = 0; S.lastGuestTime = v.currentTime; return; }
    if (Math.abs(v.currentTime - S.lastGuestTime) < 0.12) {
      S.stallTicks++;
      if (S.stallTicks >= 4) { resyncGuest(false); toast('Drift grew, re-syncing…'); }
    } else {
      S.stallTicks = 0;
    }
    S.lastGuestTime = v.currentTime;
  }, 1000);

  /* ---------------- subtitles ---------------- */
  function parseSubs(text) {
    const cues = [];
    const src = String(text).replace(/\r/g, '').replace(/^\uFEFF/, '');
    const blocks = src.split(/\n{2,}/);
    const re = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/;
    for (let bi = 0; bi < blocks.length; bi++) {
      const lines = blocks[bi].split('\n').filter(function (l) { return l.trim() !== ''; });
      if (!lines.length) continue;
      let i = 0;
      if (/^\d+$/.test(lines[0].trim())) i = 1;
      const tm = (lines[i] || '').match(re);
      if (!tm) continue;
      const toS = function (h, m, s, ms) { return (+h) * 3600 + (+m) * 60 + (+s) + (+String(ms).padEnd(3, '0')) / 1000; };
      let body = lines.slice(i + 1).join('\n')
        .replace(/\{[^}]*\}/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\\N/gi, '\n')
        .trim();
      if (!body) continue;
      cues.push({ s: toS(tm[1], tm[2], tm[3], tm[4]), e: toS(tm[5], tm[6], tm[7], tm[8]), t: body });
    }
    cues.sort(function (a, b) { return a.s - b.s; });
    return cues;
  }

  function applyCues(cues, name, broadcast) {
    S.cues = cues;
    S.subName = name || '';
    S.lastCue = null;
    subLayer.innerHTML = '';
    $('#subNote').textContent = cues.length
      ? 'Loaded: ' + (name || 'Subtitle') + ' (' + cues.length + ' lines)'
      : 'No subtitle loaded.';
    if (broadcast) sendSubs(cues, S.subName);
  }

  function sendSubsTo(id, cues, name) {
    const payload = JSON.stringify({ name: name || '', cues: cues });
    const CH = 45000;
    const n = Math.max(1, Math.ceil(payload.length / CH));
    const put = function (obj) { if (id) sendTo(id, obj); else send(obj); };
    put({ k: 'subsStart', n: n, name: name || '' });
    for (let i = 0; i < n; i++) {
      put({ k: 'subsPart', i: i, d: payload.slice(i * CH, (i + 1) * CH) });
    }
    put({ k: 'subsEnd' });
  }
  function sendSubs(cues, name) { sendSubsTo(null, cues, name); }

  function findCue(cues, t) {
    let lo = 0, hi = cues.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].s <= t) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    if (best < 0) return null;
    const c = cues[best];
    return t <= c.e ? c : null;
  }

  let rafId = null;
  function renderLoop() {
    rafId = requestAnimationFrame(renderLoop);
    if (!S.cues.length || !S.subsOn) {
      if (S.lastCue) { subLayer.innerHTML = ''; S.lastCue = null; }
      return;
    }
    let t = estimatedHostTime() - S.subOffset;
    if (S.role === 'guest') t -= (S.rtt / 2) / 1000;
    const cue = findCue(S.cues, t);
    if (cue === S.lastCue) return;
    S.lastCue = cue;
    if (!cue) { subLayer.innerHTML = ''; return; }
    const span = document.createElement('span');
    span.textContent = cue.t;
    subLayer.innerHTML = '';
    subLayer.appendChild(span);
  }
  renderLoop();

  /* offset + toggle */
  function setOffset(v, broadcast) {
    S.subOffset = Math.max(-60, Math.min(60, v));
    syncOffsetUi();
    if (broadcast) send({ k: 'subOff', v: S.subOffset });
  }
  function syncOffsetUi() {
    $('#offRange').value = String(S.subOffset);
    $('#offLabel').textContent = (S.subOffset > 0 ? '+' : '') + S.subOffset.toFixed(1) + 's';
  }
  $('#offRange').addEventListener('input', function () { setOffset(Number($('#offRange').value), true); });
  $('#offMinus').addEventListener('click', function () { setOffset(S.subOffset - 0.5, true); });
  $('#offPlus').addEventListener('click', function () { setOffset(S.subOffset + 0.5, true); });
  $('#subOn').addEventListener('change', function () {
    S.subsOn = $('#subOn').checked;
    if (!S.subsOn) { subLayer.innerHTML = ''; S.lastCue = null; }
    send({ k: 'subToggle', v: S.subsOn });
  });

  /* search */
  $('#btnSubSearch').addEventListener('click', searchSubtitles);
  $('#subQuery').addEventListener('keydown', function (e) { if (e.key === 'Enter') searchSubtitles(); });

  function searchSubtitles() {
    const q = ($('#subQuery').value || '').trim();
    const year = ($('#subYear').value || '').trim();
    const box = $('#subResults');
    if (!q) { $('#subQuery').focus(); return; }
    box.innerHTML = '<p class="note">Searching…</p>';
    const type = ($('#subType') && $('#subType').value) || 'movie';
    fetch('https://v3-cinemeta.strem.io/catalog/' + type + '/top/search=' + encodeURIComponent(q) + '.json')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        let metas = (j && j.metas) || [];
        if (year) {
          const y = metas.filter(function (m) { return String(m.releaseInfo || '').indexOf(year) === 0; });
          if (y.length) metas = y;
        }
        metas = metas.slice(0, 6);
        if (!metas.length) { box.innerHTML = '<p class="note">No results. Try the English title, or load a subtitle file.</p>'; return; }
        box.innerHTML = '';
        metas.forEach(function (m) {
          const b = document.createElement('button');
          b.className = 'subitem';
          b.type = 'button';
          const img = document.createElement('img');
          img.src = m.poster || '';
          img.alt = '';
          const info = document.createElement('div');
          const t = document.createElement('div'); t.className = 't'; t.textContent = m.name;
          const s = document.createElement('div'); s.className = 's'; s.textContent = m.releaseInfo || '';
          info.appendChild(t); info.appendChild(s);
          b.appendChild(img); b.appendChild(info);
          b.addEventListener('click', function () { loadSubList(m, box); });
          box.appendChild(b);
        });
      })
      .catch(function () { box.innerHTML = '<p class="note">Search failed (maybe the connection dropped). Try again or load a file.</p>'; });
  }

  function loadSubList(meta, box) {
    box.innerHTML = '<p class="note">Fetching subtitles…</p>';
    const lang = $('#subLang').value || 'ara';
    const type = ($('#subType') && $('#subType').value) || 'movie';
    const id = meta.imdb_id || meta.id;
    let url;
    if (type === 'series') {
      const se = $('#subSeason') ? $('#subSeason').value || '1' : '1';
      const ep = $('#subEpisode') ? $('#subEpisode').value || '1' : '1';
      url = 'https://opensubtitles-v3.strem.io/subtitles/series/' + id + ':' + se + ':' + ep + '.json';
    } else {
      url = 'https://opensubtitles-v3.strem.io/subtitles/movie/' + id + '.json';
    }
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        let subs = (j && j.subtitles) || [];
        const pick = subs.filter(function (s) { return s.lang === lang; });
        subs = (pick.length ? pick : subs).slice(0, 8);
        if (!subs.length) { box.innerHTML = '<p class="note">No subtitle for that film on OpenSubtitles. Load a file from your device.</p>'; return; }
        box.innerHTML = '';
        subs.forEach(function (s) {
          const b = document.createElement('button');
          b.className = 'subitem';
          b.type = 'button';
          const info = document.createElement('div');
          const t = document.createElement('div'); t.className = 't'; t.textContent = s.subtitleFileName || meta.name;
          const d = document.createElement('div'); d.className = 's'; d.textContent = s.movieReleaseName || '';
          info.appendChild(t); info.appendChild(d);
          const l = document.createElement('span'); l.className = 'lang'; l.textContent = LANG_NAMES[s.lang] || s.lang;
          b.appendChild(info); b.appendChild(l);
          b.addEventListener('click', function () { downloadSub(s, box); });
          box.appendChild(b);
        });
      })
      .catch(function () { box.innerHTML = '<p class="note">Could not fetch subtitles. Try again or load a file.</p>'; });
  }

  function downloadSub(sub, box) {
    box.innerHTML = '<p class="note">Downloading the subtitle…</p>';
    fetch(sub.url)
      .then(function (r) { return r.text(); })
      .then(function (txt) {
        const cues = parseSubs(txt);
        if (!cues.length) { box.innerHTML = '<p class="note">That file is not readable as SRT.</p>'; return; }
        applyCues(cues, sub.subtitleFileName || 'Subtitle', true);
        box.innerHTML = '<p class="note">Done. The subtitle is on for the whole room. Use the offset below if the timing is off.</p>';
      })
      .catch(function () { box.innerHTML = '<p class="note">Download failed. Try another one.</p>'; });
  }

  $('#btnSubFile').addEventListener('click', function () { $('#subFile').click(); });
  $('#subFile').addEventListener('change', function () {
    const f = $('#subFile').files && $('#subFile').files[0];
    if (!f) return;
    const rd = new FileReader();
    rd.onload = function () {
      const cues = parseSubs(String(rd.result || ''));
      if (!cues.length) { toast('That is not a valid SRT file.'); return; }
      applyCues(cues, f.name, true);
      toast('Subtitle loaded and sent to everyone.');
    };
    rd.readAsText(f);
  });

  /* ---------------- chat ---------------- */
  chatForm.addEventListener('submit', function (e) {
    e.preventDefault();
    const v = (chatInput.value || '').trim();
    if (!v) return;
    chatInput.value = '';
    const text = v.slice(0, 500);
    chatMsg('You', text, true, 'Y');
    if (S.role === 'host') broadcast({ k: 'chat', from: 'host', text: text });
    else send({ k: 'chat', from: 'guest', name: myName(), text: text });
  });

  /* ---------------- reactions + back ---------------- */
  $('#btnBack').addEventListener('click', function () {
    if (S.role === 'host' && S.connected && !confirm('If you leave, the room closes for everyone else. Leave?')) return;
    if (S.role === 'guest') send({ k: 'bye' });
    location.hash = '';
    setTimeout(route, 10);
  });

  /* ---------------- share ---------------- */
  function copyLink() {
    const url = inviteUrl();
    const done = function () { toast('Link copied. Send it to your friend.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, fallback);
    } else fallback();
    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast(url, 6000); }
      document.body.removeChild(ta);
    }
  }
  $('#btnCopy').addEventListener('click', copyLink);
  $('#btnInviteCopy').addEventListener('click', copyLink);
  $('#btnShare').addEventListener('click', function () {
    const url = inviteUrl();
    if (navigator.share) {
      navigator.share({ title: 'Moza Party', text: 'Watch together — code ' + S.code, url: url }).catch(function () { });
    } else copyLink();
  });

  /* ---------------- tabs ---------------- */
  Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) {
    b.addEventListener('click', function () {
      Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (x) { x.setAttribute('aria-selected', 'false'); });
      b.setAttribute('aria-selected', 'true');
      ['chat', 'subs', 'info'].forEach(function (n) {
        $('#pane-' + n).classList.toggle('hidden', n !== b.dataset.tab);
      });
    });
  });

  /* ---------------- clubs ---------------- */
  const CL = { code: '', club: null };

  function api(path, opts) {
    const o = opts || {};
    return fetch('/api' + path, {
      method: o.method || 'GET',
      headers: o.body ? { 'content-type': 'application/json' } : undefined,
      body: o.body ? JSON.stringify(o.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { const e = new Error(j.error || 'http-' + r.status); e.code = j.error || 'http'; throw e; }
        return j;
      });
    });
  }

  function lget(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lset(k, v) { try { localStorage.setItem(k, v); } catch (e) { } }
  function myClubs() {
    try { const a = JSON.parse(localStorage.getItem('mp.clubs') || '[]'); return Array.isArray(a) ? a : []; }
    catch (e) { return []; }
  }
  function rememberClub(c) {
    const list = myClubs().filter(function (x) { return x !== c; });
    list.unshift(c);
    lset('mp.clubs', JSON.stringify(list.slice(0, 12)));
  }
  function clubName(c) { return lget('mp.club.' + c) || ''; }
  function setClubName(c, name) {
    if (name) { lset('mp.club.' + c, name); lset('mp.name', name); S.myName = name; }
  }

  function fmtWhen(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('en-US', {
        weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'
      }).format(d);
    } catch (e) { return d.toLocaleString(); }
  }

  function relWhen(iso) {
    const t = new Date(iso).getTime();
    if (isNaN(t)) return '';
    const diff = t - now();
    const min = Math.round(Math.abs(diff) / 60000);
    if (Math.abs(diff) < 60000) return 'now';
    let unit;
    if (min < 60) unit = min + ' min';
    else if (min < 60 * 24) unit = Math.round(min / 60) + ' hr';
    else unit = Math.round(min / 1440) + ' d';
    return diff > 0 ? 'in ' + unit : unit + ' ago';
  }

  function clubUrl(code) { return location.origin + location.pathname + '#/club/' + code; }

  function copyText(text, msg) {
    const done = function () { toast(msg || 'Copied.'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast(text, 6000); }
      document.body.removeChild(ta);
    }
  }

  function renderClubs() {
    const box = $('#myClubs');
    $('#clubMe').value = myName();
    const codes = myClubs();
    if (!codes.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="panel"><div class="panel-head"><h2 class="panel-title">Your clubs</h2></div>' +
      '<div id="clubCards" class="events"><p class="note">Loading…</p></div></div>';
    const cards = $('#clubCards');
    Promise.all(codes.slice(0, 8).map(function (c) {
      return api('/clubs/' + c).then(function (j) { return j.club; }).catch(function () { return null; });
    })).then(function (clubs) {
      cards.innerHTML = '';
      clubs.forEach(function (club) { if (club) cards.appendChild(clubCard(club)); });
      if (!cards.children.length) cards.innerHTML = '<p class="note">No clubs saved on this device.</p>';
    });
  }

  function clubCard(club) {
    const next = nextEvent(club);
    const el = document.createElement('div');
    el.className = 'event';
    el.innerHTML = '<div class="ev-top"><span class="ev-title"></span><span class="ev-when"></span></div>' +
      '<div class="ev-state"></div>' +
      '<div class="ev-actions"><a class="btn sm" href="#/club/' + club.code + '">Open club</a></div>';
    $('.ev-title', el).textContent = club.name;
    $('.ev-when', el).textContent = club.members.length + ' members';
    $('.ev-state', el).textContent = next ? next.title + ' · ' + fmtWhen(next.at) : 'No screening yet';
    return el;
  }

  function openClub(code, attempt) {
    CL.code = code;
    CL.club = null;
    const n = attempt || 0;
    $('#clubCodeChip').textContent = code;
    if (!n) {
      $('#clubTitle').textContent = 'Club';
      $('#clubEvents').innerHTML = '<p class="note">Loading the club…</p>';
      $('#clubMembers').innerHTML = '';
      $('#clubCount').textContent = '';
      $('#clubNext').textContent = '';
    }
    api('/clubs/' + code).then(function (j) {
      if (CL.code !== code) return;
      CL.club = j.club;
      renderClub(j.club);
    }).catch(function (e) {
      if (CL.code !== code) return;
      if (e.code === 'club-not-found' && n < 16) {
        if (n === 1) $('#clubEvents').innerHTML = '<p class="note">Waiting for the club to sync. A new club can take a moment to appear.</p>';
        setTimeout(function () { if (CL.code === code) openClub(code, n + 1); }, 2000);
        return;
      }
      $('#clubEvents').innerHTML = '<p class="note">No club with that code. Check it and try again.</p>';
      $('#clubMembers').innerHTML = '';
    });
  }

  function renderClub(club) {
    $('#clubTitle').textContent = club.name;
    $('#clubCodeChip').textContent = club.code;
    const me = clubName(club.code);

    const box = $('#clubMembers');
    box.innerHTML = '';
    club.members.forEach(function (m) {
      const s = document.createElement('span');
      s.className = 'member' + (m.name === me ? ' me' : '');
      const dot = document.createElement('span'); dot.className = 'dot'; dot.textContent = m.name.slice(0, 1);
      const nm = document.createElement('span'); nm.textContent = m.name;
      s.appendChild(dot); s.appendChild(nm);
      box.appendChild(s);
    });
    if (!club.members.length) box.innerHTML = '<p class="note">No members yet.</p>';
    $('#clubCount').textContent = club.members.length + ' members';

    const isMember = club.members.some(function (m) { return m.name === me; });
    const nameInput = $('#clubJoinName');
    const joinBtn = $('#btnClubJoin');
    if (isMember) {
      joinBtn.classList.add('hidden');
      nameInput.classList.add('hidden');
      $('#clubJoinNote').textContent = '';
    } else {
      joinBtn.classList.remove('hidden');
      joinBtn.textContent = 'Join club';
      nameInput.classList.toggle('hidden', !!me);
      if (!me) nameInput.value = myName();
      $('#clubJoinNote').textContent = me ? '' : 'Type your name first.';
    }

    renderEvents(club);

    const d = new Date(now() + 3600 * 1000);
    if (!$('#evDate').value) {
      $('#evDate').value = d.toISOString().slice(0, 10);
      $('#evTime').value = String(d.getHours()).padStart(2, '0') + ':00';
    }
  }

  function nextEvent(club) {
    const t = now();
    const list = (club.events || []).filter(function (e) { return new Date(e.at).getTime() + 3 * 3600e3 > t; });
    return list[0] || null;
  }

  function renderEvents(club) {
    const box = $('#clubEvents');
    box.innerHTML = '';
    if (!club.events.length) {
      box.innerHTML = '<p class="note">No screenings yet. Add one below and send the club code to your members.</p>';
      $('#clubNext').textContent = '';
      return;
    }
    const t = now();
    club.events.forEach(function (ev) {
      const at = new Date(ev.at).getTime();
      const live = t >= at - 15 * 60000 && t <= at + 3 * 3600e3;
      const el = document.createElement('div');
      el.className = 'event' + (live ? ' now' : '');
      el.innerHTML = '<div class="ev-top"><span class="ev-title"></span><span class="ev-when"></span></div>' +
        '<div class="ev-state"></div>' +
        '<div class="ev-actions">' +
        '<a class="btn primary sm" href="#/room/' + ev.room + '/host">Play the film</a>' +
        '<a class="btn sm" href="#/room/' + ev.room + '">Watch along</a>' +
        '<button class="btn quiet sm" type="button" data-del="' + ev.id + '">Remove</button>' +
        '</div>';
      $('.ev-title', el).textContent = ev.title;
      $('.ev-when', el).textContent = fmtWhen(ev.at);
      const st = $('.ev-state', el);
      st.textContent = relWhen(ev.at) + ' · room ' + ev.room;
      if (live) st.classList.add('live');
      box.appendChild(el);
    });
    const nx = nextEvent(club);
    $('#clubNext').textContent = nx ? 'Next: ' + nx.title : '';
  }

  function createClub() {
    const name = ($('#clubName').value || '').trim();
    const me = ($('#clubMe').value || '').trim();
    const note = $('#clubCreateNote');
    if (name.length < 2) { note.textContent = 'Type a club name.'; $('#clubName').focus(); return; }
    if (!me) { note.textContent = 'Type your name.'; $('#clubMe').focus(); return; }
    note.textContent = 'Creating the club…';
    $('#btnClubCreate').disabled = true;
    api('/clubs', { method: 'POST', body: { name: name, me: me } }).then(function (j) {
      note.textContent = '';
      setClubName(j.club.code, me);
      rememberClub(j.club.code);
      location.hash = '#/club/' + j.club.code;
    }).catch(function (e) {
      note.textContent = e.code === 'storage-unavailable'
        ? 'Storage is unavailable right now. Try again.'
        : 'Could not create the club. Try again.';
    }).then(function () { $('#btnClubCreate').disabled = false; });
  }

  function openClubByCode() {
    const v = ($('#clubCodeInput').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (v.length < 3) { $('#clubCodeInput').focus(); return; }
    location.hash = '#/club/' + v;
  }

  function joinClub() {
    const code = CL.code;
    let me = clubName(code);
    if (!me) me = ($('#clubJoinName').value || '').trim();
    if (!me) { $('#clubJoinName').focus(); $('#clubJoinNote').textContent = 'Type your name first.'; return; }
    $('#btnClubJoin').disabled = true;
    api('/clubs/' + code + '/join', { method: 'POST', body: { me: me } }).then(function (j) {
      setClubName(code, me);
      rememberClub(code);
      CL.club = j.club;
      renderClub(j.club);
      toast('You joined ' + j.club.name);
    }).catch(function () {
      toast('Could not join. Try again.');
    }).then(function () { $('#btnClubJoin').disabled = false; });
  }

  function addEvent(e) {
    e.preventDefault();
    const code = CL.code;
    const title = ($('#evTitle').value || '').trim();
    const date = $('#evDate').value;
    const time = $('#evTime').value;
    const note = $('#eventNote');
    if (!title) { note.textContent = 'Type the film title.'; $('#evTitle').focus(); return; }
    if (!date || !time) { note.textContent = 'Pick a date and time.'; return; }
    const at = new Date(date + 'T' + time + ':00');
    if (isNaN(at.getTime())) { note.textContent = 'That date is not clear.'; return; }
    note.textContent = 'Saving…';
    $('#btnAddEvent').disabled = true;
    api('/clubs/' + code + '/events', { method: 'POST', body: { title: title, at: at.toISOString(), me: clubName(code) } })
      .then(function (j) {
        note.textContent = 'Saved. Room ' + j.event.room + ' for everyone.';
        $('#evTitle').value = '';
        CL.club = j.club;
        renderClub(j.club);
      })
      .catch(function () { note.textContent = 'Could not save the screening. Try again.'; })
      .then(function () { $('#btnAddEvent').disabled = false; });
  }

  function onEventClick(e) {
    const b = e.target.closest('[data-del]');
    if (!b || !CL.club) return;
    const id = b.getAttribute('data-del');
    const code = CL.code;
    api('/clubs/' + code + '/events/' + id, { method: 'DELETE' }).then(function (j) {
      CL.club = j.club;
      renderClub(j.club);
    }).catch(function () { toast('Could not remove the screening.'); });
  }

  $('#btnClubsBack').addEventListener('click', function () { location.hash = ''; });
  $('#btnClubBack').addEventListener('click', function () { location.hash = '#/clubs'; });
  $('#btnClubCreate').addEventListener('click', createClub);
  $('#btnClubOpen').addEventListener('click', openClubByCode);
  $('#clubCodeInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') openClubByCode(); });
  $('#btnClubJoin').addEventListener('click', joinClub);
  $('#eventForm').addEventListener('submit', addEvent);
  $('#clubEvents').addEventListener('click', onEventClick);
  $('#btnClubCopy').addEventListener('click', function () { copyText(clubUrl(CL.code), 'Club link copied. Send it to the members.'); });
  $('#btnClubShare').addEventListener('click', function () {
    const url = clubUrl(CL.code);
    if (navigator.share) navigator.share({ title: 'Moza Party', text: 'Club ' + (CL.club ? CL.club.name : ''), url: url }).catch(function () { });
    else copyText(url, 'Club link copied.');
  });
  setInterval(function () {
    if (CL.club && !clubScreen.classList.contains('hidden')) renderEvents(CL.club);
  }, 30000);

  /* ---------------- misc ---------------- */
  window.addEventListener('beforeunload', function (e) {
    if (S.role === 'host' && S.connected) {
      send({ k: 'bye' });
      e.preventDefault();
      e.returnValue = '';
    }
  });

  buildReactBar();
  syncOffsetUi();
  window.__sahra = S;
  route();
})();
