// Checks the /api/turn endpoint in all three states, then that the client picks the servers up.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const dir = new URL('..', import.meta.url).pathname;
const apiSrc = readFileSync(dir + 'src/api.js', 'utf8');
const api = new Function(apiSrc + '\nreturn __api;')();
const call = async (env) => {
  const url = new URL('http://local/api/turn');
  const r = await api(new Request(url.toString()), env, url);
  return { status: r.status, body: await r.json() };
};

console.log('no config ->', JSON.stringify(await call({})));  // expect configured:false, empty list
console.log('bad kv only ->', JSON.stringify(await call({ CLUBS: {} })));

const realFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  const url = typeof input === 'string' ? input : (input && input.url) || '';
  if (url.includes('metered.live')) {
    return new Response(JSON.stringify([
      { urls: 'turn:standard.relay.metered.ca:80', username: 'u', credential: 'c' }
    ]), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('rtc.live.cloudflare.com')) {
    return new Response(JSON.stringify({ iceServers: { urls: ['turn:turn.cloudflare.com:3478'], username: 'cf', credential: 'cp' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return realFetch(input);
};
console.log('metered ->', JSON.stringify(await call({ METERED_APP: 'app', METERED_API_KEY: 'k' })));
console.log('cloudflare ->', JSON.stringify(await call({ TURN_KEY_ID: 'id', TURN_API_TOKEN: 't' })));
globalThis.fetch = realFetch;

// client pickup against the local server running with MOCK_TURN=metered
const BASE = process.env.BASE || 'http://localhost:8124';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--mute-audio'] });
const p = await (await b.newContext({ viewport: { width: 1000, height: 800 } })).newPage();
await p.goto(BASE + '/#/room/TURN' + Math.floor(Math.random() * 90 + 10) + '/host', { waitUntil: 'load' });
const t0 = Date.now();
let servers = null;
while (Date.now() - t0 < 15000) {
  servers = await p.evaluate(() => (window.__sahra && window.__sahra.iceServers) || null).catch(() => null);
  if (servers && servers.some((s) => JSON.stringify(s.urls).includes('turn:'))) break;
  await new Promise((r) => setTimeout(r, 400));
}
console.log('client iceServers ->', JSON.stringify(servers));
console.log('provider ->', await p.evaluate(() => window.__sahra.turnProvider));
await b.close();
