/* Moza Party — clubs API. Runs in Cloudflare Pages Functions (_worker.js) and in the local test server.
   No imports: build.mjs inlines this file, and test/serve.mjs evals it. */
var __api = (function () {
  'use strict';

  var ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var MAX_MEMBERS = 60;
  var MAX_EVENTS = 40;

  function code(n) {
    var a = new Uint8Array(n);
    crypto.getRandomValues(a);
    var s = '';
    for (var i = 0; i < n; i++) s += ALPHA[a[i] % ALPHA.length];
    return s;
  }

  function out(obj, status) {
    return new Response(JSON.stringify(obj), {
      status: status || 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
    });
  }

  function clean(v, max) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function normCode(v) {
    return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  }

  async function load(env, c) {
    if (!c) return null;
    return await env.CLUBS.get('club:' + c, 'json');
  }

  async function save(env, club) {
    await env.CLUBS.put('club:' + club.code, JSON.stringify(club));
    return club;
  }

  function view(club) {
    return {
      code: club.code,
      name: club.name,
      createdAt: club.createdAt,
      members: club.members || [],
      events: (club.events || []).slice().sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); })
    };
  }

  async function body(request) {
    try { return await request.json(); } catch (e) { return {}; }
  }

  function addMember(club, name) {
    var n = clean(name, 24);
    if (!n) return;
    var found = (club.members || []).some(function (m) { return m.name === n; });
    if (!found && club.members.length < MAX_MEMBERS) club.members.push({ name: n, at: new Date().toISOString() });
  }

  /* Short-lived TURN credentials. Nothing is hard-coded: whichever free service the account
     has enabled supplies the values, and the key never reaches the browser.
     - Metered Open Relay: env.METERED_APP + env.METERED_API_KEY
     - Cloudflare Realtime TURN: env.TURN_KEY_ID + env.TURN_API_TOKEN
     Returns 503 turn-not-configured until one of them exists. */
  async function turnCredentials(env) {
    var ttl = Number(env.TURN_TTL) || 3600;
    if (ttl < 600) ttl = 600;
    if (ttl > 86400) ttl = 86400;

    if (env.METERED_APP && env.METERED_API_KEY) {
      var u = 'https://' + env.METERED_APP + '.metered.live/api/v1/turn/credentials?apiKey=' + encodeURIComponent(env.METERED_API_KEY);
      var r = await fetch(u);
      if (!r.ok) return out({ error: 'turn-upstream', status: r.status }, 502);
      var list = await r.json();
      if (!Array.isArray(list) || !list.length) return out({ error: 'turn-empty' }, 502);
      return out({ provider: 'metered', iceServers: list, ttl: ttl });
    }

    if (env.TURN_KEY_ID && env.TURN_API_TOKEN) {
      var res = await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/' + env.TURN_KEY_ID + '/credentials/generate', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + env.TURN_API_TOKEN, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: ttl })
      });
      if (!res.ok) return out({ error: 'turn-upstream', status: res.status }, 502);
      var j = await res.json();
      if (!j || !j.iceServers) return out({ error: 'turn-shape' }, 502);
      return out({ provider: 'cloudflare', iceServers: [j.iceServers], ttl: ttl });
    }

    /* 200 with an empty list: no TURN configured is a normal state, and a non-2xx here
       would show up as a failed request in every visitor's console. */
    return out({ configured: false, iceServers: [] });
  }

  return async function handle(request, env, url) {
    var parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
    var method = request.method.toUpperCase();

    if (parts[0] === 'health') return out({ ok: true, kv: !!(env && env.CLUBS) });
    if (parts[0] === 'turn' && method === 'GET') return await turnCredentials(env);
    if (parts[0] !== 'clubs') return out({ error: 'not-found' }, 404);
    if (!env || !env.CLUBS) return out({ error: 'storage-unavailable' }, 503);

    /* POST /api/clubs  {name, me} */
    if (parts.length === 1 && method === 'POST') {
      var b = await body(request);
      var name = clean(b.name, 40);
      if (name.length < 2) return out({ error: 'name-required' }, 400);
      var club = {
        code: code(5),
        name: name,
        createdAt: new Date().toISOString(),
        members: [],
        events: []
      };
      addMember(club, b.me || '');
      await save(env, club);
      return out({ club: view(club) }, 201);
    }

    var c = normCode(parts[1]);
    if (!c) return out({ error: 'bad-code' }, 400);
    var existing = await load(env, c);
    if (!existing) return out({ error: 'club-not-found' }, 404);
    existing.members = existing.members || [];
    existing.events = existing.events || [];

    /* GET /api/clubs/:code */
    if (parts.length === 2 && method === 'GET') return out({ club: view(existing) });

    /* POST /api/clubs/:code/join {me} */
    if (parts.length === 3 && parts[2] === 'join' && method === 'POST') {
      var jb = await body(request);
      var me = clean(jb.me, 24);
      if (!me) return out({ error: 'name-required' }, 400);
      addMember(existing, me);
      await save(env, existing);
      return out({ club: view(existing) });
    }

    /* POST /api/clubs/:code/events {title, at, me} */
    if (parts.length === 3 && parts[2] === 'events' && method === 'POST') {
      var eb = await body(request);
      var title = clean(eb.title, 80);
      var at = clean(eb.at, 40);
      if (title.length < 1) return out({ error: 'title-required' }, 400);
      var when = new Date(at);
      if (isNaN(when.getTime())) return out({ error: 'bad-time' }, 400);
      if (existing.events.length >= MAX_EVENTS) return out({ error: 'too-many-events' }, 400);
      var ev = {
        id: code(8),
        title: title,
        at: when.toISOString(),
        room: code(5),
        by: clean(eb.me, 24),
        createdAt: new Date().toISOString()
      };
      existing.events.push(ev);
      await save(env, existing);
      return out({ club: view(existing), event: ev }, 201);
    }

    /* DELETE /api/clubs/:code/events/:id */
    if (parts.length === 4 && parts[2] === 'events' && method === 'DELETE') {
      var id = normCode(parts[3]);
      var before = existing.events.length;
      existing.events = existing.events.filter(function (e) { return e.id !== id; });
      if (existing.events.length === before) return out({ error: 'event-not-found' }, 404);
      await save(env, existing);
      return out({ club: view(existing) });
    }

    return out({ error: 'not-found' }, 404);
  };
})();
