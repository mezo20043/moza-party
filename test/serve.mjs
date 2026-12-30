// Local server for tests: serves dist/index.html and runs the real clubs API with an in-memory KV.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const dir = new URL('..', import.meta.url).pathname;
const html = readFileSync(dir + 'dist/index.html', 'utf8');
const apiSrc = readFileSync(dir + 'src/api.js', 'utf8');
const api = new Function(apiSrc + '\nreturn __api;')();

const store = new Map();
const env = {
  CLUBS: {
    async get(key, type) {
      const raw = store.get(key);
      if (raw == null) return null;
      return type === 'json' ? JSON.parse(raw) : raw;
    },
    async put(key, value) { store.set(key, String(value)); },
    async delete(key) { store.delete(key); }
  }
};

const mock = process.env.MOCK_TURN || '';
if (mock === 'metered') { env.METERED_APP = 'demoapp'; env.METERED_API_KEY = 'demo-key'; }
if (mock === 'cloudflare') { env.TURN_KEY_ID = 'demo-key-id'; env.TURN_API_TOKEN = 'demo-token'; }
if (mock) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, opts) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.includes('metered.live')) {
      return new Response(JSON.stringify([
        { urls: 'stun:stun.relay.metered.ca:80' },
        { urls: 'turn:standard.relay.metered.ca:80', username: 'mock-user', credential: 'mock-cred' },
        { urls: 'turns:standard.relay.metered.ca:443', username: 'mock-user', credential: 'mock-cred' }
      ]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('rtc.live.cloudflare.com')) {
      return new Response(JSON.stringify({
        iceServers: { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'cf-user', credential: 'cf-pass' }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(input, opts);
  };
}

const port = Number(process.env.PORT || 8123);
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:' + port);
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const request = new Request(url.toString(), {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : bodyText
    });
    const out = await api(request, env, url);
    const text = await out.text();
    res.writeHead(out.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(text);
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(html);
}).listen(port, () => console.log('serving on http://localhost:' + port));
