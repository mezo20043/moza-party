// End-to-end check: two independent browser contexts, host + guest, local file over WebRTC.
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 8099;
const DIST = '/workspace/sahra/dist';
const CODE = 'TEST' + Math.floor(Math.random() * 90 + 10);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const server = http.createServer((req, res) => {
  const p = req.url.split('?')[0];
  const f = p === '/' || p === '/index.html' ? path.join(DIST, 'index.html') : path.join(DIST, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('nope'); return; }
  res.writeHead(200, { 'Content-Type': f.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(PORT, '127.0.0.1', r));

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream',
    '--no-sandbox', '--disable-dev-shm-usage', '--mute-audio']
});

const errs = [];
async function mk(name) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') errs.push(name + ': ' + m.text()); });
  page.on('pageerror', e => errs.push(name + ' pageerror: ' + e.message));
  return page;
}

const wait = (ms) => new Promise(r => setTimeout(r, ms));
async function until(page, fn, ms = 30000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await page.evaluate(fn).catch(() => null);
    if (v) return v;
    await wait(400);
  }
  throw new Error('timeout waiting: ' + label);
}

const A = await mk('host');
const B = await mk('guest');
const url = `http://127.0.0.1:${PORT}/#/room/${CODE}`;

await A.goto(url + '/host');
log('host page open, waiting peer...');
await until(A, () => window.__sahra && window.__sahra.peer && window.__sahra.peer.open, 25000, 'host peer open');
log('host peer open, id=', await A.evaluate(() => window.__sahra.myId));

await B.goto(url);
log('guest page open, waiting connect...');
await until(B, () => window.__sahra && window.__sahra.connected, 30000, 'guest connected');
await until(A, () => window.__sahra.connected, 15000, 'host sees guest');
log('PASS connect');

await A.setInputFiles('#fileInput', '/workspace/sahra/test/test.mp4');
log('file given to host');
await until(A, () => window.__sahra.stream && window.__sahra.stream.getVideoTracks().length > 0, 20000, 'host captureStream');
log('PASS host captureStream, tracks=', await A.evaluate(() => window.__sahra.stream.getTracks().map(t => t.kind).join(',')));

await until(B, () => document.querySelector('#guestVideo').srcObject && document.querySelector('#guestVideo').srcObject.getVideoTracks().length > 0, 30000, 'guest stream');
log('PASS guest receives stream');
const playing = await until(B, () => document.querySelector('#guestVideo').currentTime > 1.2, 25000, 'guest playing');
log('guest currentTime advancing:', await B.evaluate(() => document.querySelector('#guestVideo').currentTime.toFixed(2)));

// host pause -> guest state
await A.evaluate(() => document.querySelector('#hostVideo').pause());
await wait(1800);
const st = await B.evaluate(() => ({ p: window.__sahra.hostPlaying, t: window.__sahra.hostTime }));
log('after host pause: guest state', JSON.stringify(st));
if (st.p !== false) throw new Error('pause did not propagate');

// host seek -> guest state
await A.evaluate(() => { const v = document.querySelector('#hostVideo'); v.currentTime = 25; });
await wait(1500);
const st2 = await B.evaluate(() => ({ t: window.__sahra.hostTime, est: window.__sahra.hostTime }));
log('after host seek to 25: guest hostTime', st2.t.toFixed(2));
if (Math.abs(st2.t - 25) > 2) throw new Error('seek did not propagate');

// resume
await A.evaluate(() => document.querySelector('#hostVideo').play());
await wait(2000);
log('guest playing again:', await B.evaluate(() => window.__sahra.hostPlaying));

// chat
await A.fill('#chatInput', 'اهلا يا صحبي 👋');
await A.press('#chatInput', 'Enter');
await wait(1200);
const chatSeen = await B.evaluate(() => document.querySelector('#msgs').innerText);
log('guest chat log:', JSON.stringify(chatSeen.slice(-80)));
if (!chatSeen.includes('اهلا')) throw new Error('chat did not arrive');

// subtitles
await A.setInputFiles('#subFile', '/workspace/sahra/test/test.srt');
await wait(2500);
const subsB = await B.evaluate(() => ({ n: window.__sahra.cues.length, txt: document.querySelector('#subLayer').innerText }));
log('guest cues:', subsB.n, 'visible:', JSON.stringify(subsB.txt));
if (!subsB.n) throw new Error('subtitles did not reach guest');

// offset propagates
await A.evaluate(() => { const r = document.querySelector('#offRange'); r.value = '2'; r.dispatchEvent(new Event('input', { bubbles: true })); });
await wait(1000);
const offB = await B.evaluate(() => window.__sahra.subOffset);
log('guest offset:', offB);
if (Math.abs(offB - 2) > 0.01) throw new Error('offset did not propagate');

// drift watchdog: stop guest playback artificially, see it recover
await B.evaluate(() => { const v = document.querySelector('#guestVideo'); v.pause(); });
await wait(7000);
const recovered = await B.evaluate(() => !document.querySelector('#guestVideo').paused);
log('guest recovered after stall:', recovered);

await B.screenshot({ path: '/workspace/sahra/test/guest.png' });
await A.screenshot({ path: '/workspace/sahra/test/host.png' });

log('errors:', errs.length ? errs.join(' | ') : 'none');
log('ALL CHECKS DONE');
await browser.close();
server.close();
process.exit(0);
