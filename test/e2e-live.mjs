// End-to-end check against the LIVE deployed site: two independent browser contexts.
import { chromium } from 'playwright-core';
const BASE = 'https://moza-party.pages.dev';
const CODE = 'LIVE' + Math.floor(Math.random() * 90 + 10);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream',
    '--no-sandbox', '--disable-dev-shm-usage', '--mute-audio']
});
const errs = [];
async function mk(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') errs.push(name + ': ' + m.text().slice(0, 160)); });
  page.on('pageerror', e => errs.push(name + ' pageerror: ' + e.message.slice(0, 160)));
  return page;
}
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(page, fn, ms = 40000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await page.evaluate(fn).catch(() => null);
    if (v) return v;
    await wait(500);
  }
  throw new Error('timeout waiting: ' + label);
}

const A = await mk('host');
const B = await mk('guest');
const url = `${BASE}/#/room/${CODE}`;

await A.goto(url + '/host', { waitUntil: 'load' });
log('live host page loaded:', await A.title());
await until(A, () => window.__sahra && window.__sahra.peer && window.__sahra.peer.open, 30000, 'host peer open');
log('PASS host peer open id=', await A.evaluate(() => window.__sahra.myId));

await B.goto(url, { waitUntil: 'load' });
await until(B, () => window.__sahra && window.__sahra.connected, 35000, 'guest connected');
await until(A, () => window.__sahra.connected, 15000, 'host sees guest');
log('PASS connect over live signalling');

await A.setInputFiles('#fileInput', '/workspace/sahra/test/small.mp4');
await until(A, () => window.__sahra.stream && window.__sahra.stream.getVideoTracks().length > 0, 25000, 'host capture');
log('PASS host capture tracks=', await A.evaluate(() => window.__sahra.stream.getTracks().map(t => t.kind).join(',')));

await until(B, () => { const v = document.querySelector('#guestVideo'); return v.srcObject && v.srcObject.getVideoTracks().length > 0; }, 35000, 'guest stream');
log('PASS guest received media');
const t1 = await until(B, () => { const v = document.querySelector('#guestVideo'); return v.currentTime > 1.5 ? v.currentTime : 0; }, 30000, 'guest playing');
log('guest playing at', t1.toFixed(2));

// sync: pause
await A.evaluate(() => document.querySelector('#hostVideo').pause());
await wait(1800);
let st = await B.evaluate(() => ({ p: window.__sahra.hostPlaying, t: window.__sahra.hostTime }));
log('pause ->', JSON.stringify(st));
if (st.p !== false) throw new Error('pause did not propagate');

// sync: seek
await A.evaluate(() => { document.querySelector('#hostVideo').currentTime = 22; });
await wait(1600);
st = await B.evaluate(() => window.__sahra.hostTime);
log('seek -> guest hostTime', st.toFixed(2));
if (Math.abs(st - 22) > 2) throw new Error('seek did not propagate');

await A.evaluate(() => document.querySelector('#hostVideo').play());
await wait(1500);
log('resume -> guest playing:', await B.evaluate(() => window.__sahra.hostPlaying));

// chat both ways
await A.fill('#chatInput', 'جاهز نتفرج؟');
await A.press('#chatInput', 'Enter');
await wait(1200);
const seenB = await B.evaluate(() => document.querySelector('#msgs').innerText);
if (!seenB.includes('جاهز')) throw new Error('chat host->guest failed');
await B.fill('#chatInput', 'يلا بينا');
await B.press('#chatInput', 'Enter');
await wait(1200);
const seenA = await A.evaluate(() => document.querySelector('#msgs').innerText);
if (!seenA.includes('يلا بينا')) throw new Error('chat guest->host failed');
log('PASS chat both directions');

// subtitles: live subtitle search then offset
const found = await A.evaluate(async () => {
  const r = await fetch('https://v3-cinemeta.strem.io/catalog/movie/top/search=the%20holdovers.json');
  const j = await r.json();
  const id = j.metas[0].imdb_id;
  const r2 = await fetch('https://opensubtitles-v3.strem.io/subtitles/movie/' + id + '.json');
  const j2 = await r2.json();
  const ar = j2.subtitles.find(s => s.lang === 'ara') || j2.subtitles[0];
  const txt = await (await fetch(ar.url)).text();
  return { id, lang: ar.lang, bytes: txt.length, cues: (txt.match(/-->/g) || []).length };
});
log('PASS live subtitle API:', JSON.stringify(found));

await A.setInputFiles('#subFile', '/workspace/sahra/test/test.srt');
await wait(2500);
const subsB = await B.evaluate(() => ({ n: window.__sahra.cues.length, vis: document.querySelector('#subLayer').innerText }));
log('guest cues:', subsB.n, JSON.stringify(subsB.vis));
if (!subsB.n) throw new Error('subs did not reach guest');
await A.evaluate(() => { const r = document.querySelector('#offRange'); r.value = '1.5'; r.dispatchEvent(new Event('input', { bubbles: true })); });
await wait(1000);
const offB = await B.evaluate(() => window.__sahra.subOffset);
if (Math.abs(offB - 1.5) > 0.01) throw new Error('offset did not propagate');
log('PASS subtitle offset shared:', offB);

// reaction
await A.click('[data-react="heart"]');
await wait(600);
const floaters = await B.evaluate(() => document.querySelectorAll('.floater').length);
log('guest floaters after host reaction:', floaters);

await A.screenshot({ path: '/workspace/sahra/test/live-host.png' });
await B.screenshot({ path: '/workspace/sahra/test/live-guest.png' });
log('console errors:', errs.length ? errs.join(' | ') : 'none');
log('ALL LIVE CHECKS PASSED');
await browser.close();
process.exit(0);
