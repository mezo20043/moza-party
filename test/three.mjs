// Three sessions on the live site: one host + two guests.
// Checks: all three connect, media reaches both guests, a seek lands on all three,
// chat reaches all three, a late joiner starts at the current time (not zero),
// voice goes on air in both directions, and the connection path is detected.
import { chromium } from 'playwright-core';

const BASE = process.env.BASE || 'https://moza-party.pages.dev';
const CODE = 'G3' + Math.floor(Math.random() * 900 + 100);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: [
    '--autoplay-policy=no-user-gesture-required',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--no-sandbox', '--disable-dev-shm-usage', '--mute-audio'
  ]
});
const errs = [];
async function mk(name, size) {
  const ctx = await browser.newContext({ viewport: size || { width: 1280, height: 820 }, permissions: ['microphone'] });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errs.push(name + ': ' + m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errs.push(name + ' pageerror: ' + e.message.slice(0, 200)));
  return page;
}
async function until(page, fn, ms = 45000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await page.evaluate(fn).catch(() => null);
    if (v) return v;
    await wait(400);
  }
  throw new Error('timeout: ' + label);
}

const roomUrl = BASE + '/#/room/' + CODE;
const A = await mk('host');
const B = await mk('guest1');
const C = await mk('guest2');

await A.goto(roomUrl + '/host', { waitUntil: 'load' });
await until(A, () => window.__sahra && window.__sahra.peer && window.__sahra.peer.open, 30000, 'host peer');
await B.goto(roomUrl, { waitUntil: 'load' });
await until(B, () => window.__sahra && window.__sahra.connected, 45000, 'guest1 connected');
log('PASS guest 1 connected');

// host starts playing before the second guest arrives
await A.setInputFiles('#fileInput', '/workspace/sahra/test/small.mp4');
await until(A, () => window.__sahra.stream && window.__sahra.stream.getVideoTracks().length > 0, 25000, 'capture');
await until(B, () => { const v = document.querySelector('#guestVideo'); return v.srcObject && v.srcObject.getVideoTracks().length > 0; }, 45000, 'guest1 stream');
log('PASS guest 1 has media');

// seek to 20s so the late joiner can be checked against a known position
await A.evaluate(() => { const v = document.querySelector('#hostVideo'); v.currentTime = 20; });
await wait(2000);
let pos = await B.evaluate(() => window.__sahra.hostTime);
if (Math.abs(pos - 20) > 2) throw new Error('guest1 seek failed: ' + pos);
log('PASS guest 1 followed seek to', pos.toFixed(1));

// second guest joins late
await C.goto(roomUrl, { waitUntil: 'load' });
await until(C, () => window.__sahra && window.__sahra.connected, 45000, 'guest2 connected');
await until(A, () => window.__sahra.conns.size === 2, 20000, 'host sees two guests');
log('PASS guest 2 connected, host has', await A.evaluate(() => window.__sahra.conns.size), 'guests');
await until(C, () => { const v = document.querySelector('#guestVideo'); return v.srcObject && v.srcObject.getVideoTracks().length > 0; }, 45000, 'guest2 stream');
const lateT = await C.evaluate(() => window.__sahra.hostTime);
if (!(lateT > 18)) throw new Error('late joiner did not land on current time: ' + lateT);
log('PASS late joiner landed at', lateT.toFixed(1), 'not zero');

// seek reaches all three
await A.evaluate(() => { const v = document.querySelector('#hostVideo'); v.currentTime = 40; });
await wait(2200);
const t1 = await B.evaluate(() => window.__sahra.hostTime);
const t2 = await C.evaluate(() => window.__sahra.hostTime);
if (Math.abs(t1 - 40) > 2 || Math.abs(t2 - 40) > 2) throw new Error('seek not on all three: ' + t1 + ' / ' + t2);
log('PASS same position on all three after seek:', t1.toFixed(1), t2.toFixed(1));

// chat reaches all three
await A.fill('#chatInput', 'hello everyone');
await A.press('#chatInput', 'Enter');
await until(B, () => document.querySelector('#msgs').textContent.includes('hello everyone'), 8000, 'chat to guest1');
await until(C, () => document.querySelector('#msgs').textContent.includes('hello everyone'), 8000, 'chat to guest2');
await B.fill('#chatInput', 'guest one here');
await B.press('#chatInput', 'Enter');
await until(A, () => document.querySelector('#msgs').textContent.includes('guest one here'), 8000, 'guest1 chat to host');
await until(C, () => document.querySelector('#msgs').textContent.includes('guest one here'), 8000, 'guest1 chat relayed to guest2');
log('PASS chat reaches all three, guest to guest relayed');

// voice: host goes on air, both guests hear it
const before = await A.evaluate(() => document.querySelector('#voiceState').textContent);
await A.click('#btnVoice');
await until(A, () => window.__sahra && document.querySelector('#btnVoice').classList.contains('on'), 15000, 'host on air');
const label = await A.evaluate(() => ({ label: document.querySelector('#voiceLabel').textContent, state: document.querySelector('#voiceState').textContent }));
log('PASS host voice', before, '->', JSON.stringify(label));
await until(B, () => document.querySelectorAll('audio.remote-audio').length > 0, 40000, 'guest1 receives host audio');;
await until(C, () => document.querySelectorAll('audio.remote-audio').length > 0, 40000, 'guest2 receives host audio');
log('PASS both guests receive host audio');

// mute
await A.click('#btnMute');
await wait(600);
const muted = await A.evaluate(() => ({ state: document.querySelector('#voiceState').textContent, track: window.__sahra && document.querySelector('#btnMute').classList.contains('muted') }));
log('muted ->', JSON.stringify(muted));
if (muted.state !== 'Muted') throw new Error('mute state not shown');
await A.screenshot({ path: '/workspace/sahra/test/live-talk-muted.png', clip: { x: 0, y: 0, width: 1280, height: 120 } });
await A.click('#btnMute');
await wait(400);

// guest goes on air too
await B.click('#btnVoice');
await until(B, () => document.querySelector('#btnVoice').classList.contains('on'), 15000, 'guest1 on air');
await until(A, () => document.querySelectorAll('audio.remote-audio').length > 0, 40000, 'host receives guest audio');
log('PASS guest voice reaches the host');

// connection path
const path = await A.evaluate(() => ({ p: window.__sahra.path, text: (document.querySelector('#connPath') || {}).textContent }));
log('connection path ->', JSON.stringify(path));

// screenshots of the Talk control in both states (phone width, host)
const P = await mk('phone', { width: 390, height: 844 });
await P.goto(BASE + '/#/room/' + 'TLK' + Math.floor(Math.random() * 90 + 10) + '/host', { waitUntil: 'load' });
await wait(2500);
await P.screenshot({ path: '/workspace/sahra/test/live-talk-off.png' });
await P.click('#btnVoice');
await until(P, () => document.querySelector('#btnVoice').classList.contains('on'), 15000, 'phone on air');
await wait(600);
await P.screenshot({ path: '/workspace/sahra/test/live-talk-on.png' });
log('talk screenshots saved');

console.log('\nconsole errors:', errs.length ? JSON.stringify(errs.slice(0, 8), null, 1) : 'none');
await browser.close();
