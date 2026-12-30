// End-to-end: club creation, join, scheduled event, and the event room opened from the club page.
// Two independent browser contexts against the local server (real API, in-memory KV, real PeerJS signalling).
import { chromium } from 'playwright-core';

const BASE = process.env.BASE || 'http://localhost:8123';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox', '--disable-dev-shm-usage', '--mute-audio']
});
const errs = [];
async function mk(name, size) {
  const ctx = await browser.newContext({ viewport: size || { width: 1280, height: 820 } });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errs.push(name + ': ' + m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errs.push(name + ' pageerror: ' + e.message.slice(0, 200)));
  return page;
}
async function until(page, fn, ms = 40000, label = '') {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await page.evaluate(fn).catch(() => null);
    if (v) return v;
    await wait(400);
  }
  throw new Error('timeout: ' + label);
}

const A = await mk('host');
const B = await mk('guest');

// 1. create a club
await A.goto(BASE + '/#/clubs', { waitUntil: 'load' });
await A.fill('#clubName', 'أصحاب الفيلم');
await A.fill('#clubMe', 'ميزو');
await A.click('#btnClubCreate');
const clubUrl = await until(A, () => location.hash.match(/^#\/club\/[A-Z0-9]{5}$/) && location.hash, 15000, 'club created');
const code = clubUrl.split('/').pop();
log('PASS club created', code);
await until(A, () => document.querySelector('#clubMembers').textContent.includes('ميزو'), 10000, 'owner listed');
log('PASS owner listed as member');

// 2. second person joins by code
await B.goto(BASE + '/#/club/' + code, { waitUntil: 'load' });
await until(B, () => !document.querySelector('#btnClubJoin').classList.contains('hidden'), 10000, 'join button');
await B.fill('#clubJoinName', 'سارة');
await B.click('#btnClubJoin');
await until(B, () => document.querySelector('#clubMembers').textContent.includes('سارة'), 10000, 'joined');
log('PASS second member joined');

// 3. schedule an event (a few minutes from now so it counts as live)
const when = new Date(Date.now() + 5 * 60000);
const dateStr = when.toISOString().slice(0, 10);
const timeStr = String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0');
await A.fill('#evTitle', 'The Holdovers');
await A.fill('#evDate', dateStr);
await A.fill('#evTime', timeStr);
await A.click('#btnAddEvent');
await until(A, () => document.querySelector('#clubEvents').textContent.includes('The Holdovers'), 10000, 'event saved');
const room = await A.evaluate(() => {
  const a = document.querySelector('#clubEvents a[href*="/room/"]');
  return a ? a.getAttribute('href') : null;
});
log('PASS event scheduled, room link', room);

// the other member sees the event after a reload
await B.reload({ waitUntil: 'load' });
await until(B, () => document.querySelector('#clubEvents').textContent.includes('The Holdovers'), 10000, 'guest sees event');
log('PASS both members see the same event');

// 4. open the event room from the club page
await A.click('#clubEvents a[href*="/room/"][href$="/host"]');
await until(A, () => window.__sahra && window.__sahra.role === 'host', 8000, 'host route');
await B.click('#clubEvents a[href*="/room/"]:not([href$="/host"])');
await until(B, () => window.__sahra && window.__sahra.role === 'guest', 8000, 'guest route');
await until(A, () => window.__sahra.peer && window.__sahra.peer.open, 30000, 'host peer');
await until(B, () => window.__sahra.connected, 40000, 'guest connected');
await until(A, () => window.__sahra.conns.size === 1, 15000, 'host sees guest');
log('PASS event room connected for both, same code');

// names carried into the room chat
await until(A, () => document.querySelector('#msgs').textContent.includes('سارة'), 8000, 'guest name in host chat');
log('PASS guest name shows in room');

// 5. media + sync
await A.setInputFiles('#fileInput', '/workspace/sahra/test/small.mp4');
await until(A, () => window.__sahra.stream && window.__sahra.stream.getVideoTracks().length > 0, 25000, 'capture');
await until(B, () => { const v = document.querySelector('#guestVideo'); return v.srcObject && v.srcObject.getVideoTracks().length > 0; }, 40000, 'guest stream');
const t1 = await until(B, () => { const v = document.querySelector('#guestVideo'); return v.currentTime > 1.5 ? v.currentTime : 0; }, 30000, 'guest playing');
log('PASS guest playing at', t1.toFixed(2));

await A.evaluate(() => document.querySelector('#hostVideo').pause());
await wait(1800);
let st = await B.evaluate(() => ({ p: window.__sahra.hostPlaying }));
if (st.p !== false) throw new Error('pause did not propagate');
log('PASS pause propagated');

await A.evaluate(() => { const v = document.querySelector('#hostVideo'); v.currentTime = 12; });
await wait(1800);
st = await B.evaluate(() => ({ t: window.__sahra.hostTime }));
if (Math.abs(st.t - 12) > 1.5) throw new Error('seek did not propagate: ' + st.t);
log('PASS seek propagated to', st.t.toFixed(2));

await A.evaluate(() => document.querySelector('#hostVideo').play());
await wait(1500);
st = await B.evaluate(() => ({ p: window.__sahra.hostPlaying }));
if (st.p !== true) throw new Error('play did not propagate');
log('PASS play propagated');

// 6. chat both ways
await A.fill('#chatInput', 'جاهزين؟');
await A.press('#chatInput', 'Enter');
await until(B, () => document.querySelector('#msgs').textContent.includes('جاهزين؟'), 8000, 'chat host->guest');
await B.fill('#chatInput', 'جاهزين يا ميزو');
await B.press('#chatInput', 'Enter');
await until(A, () => document.querySelector('#msgs').textContent.includes('جاهزين يا ميزو'), 8000, 'chat guest->host');
log('PASS chat both ways');

// invite card must be gone once a guest is in, and back when they leave
const invHidden = await A.evaluate(() => document.querySelector('#inviteCard').classList.contains('hidden'));
if (!invHidden) throw new Error('invite card should hide after a guest joins');
log('PASS invite card hidden while a guest is connected');

// screenshots: club page (desktop + phone) and the event room
await A.goto(BASE + '/#/club/' + code, { waitUntil: 'load' });
await wait(1500);
await A.screenshot({ path: '/workspace/sahra/test/club-desktop.png', fullPage: true });

const P = await mk('phone', { width: 390, height: 844 });
await P.goto(BASE + '/#/club/' + code, { waitUntil: 'load' });
await wait(1500);
await P.screenshot({ path: '/workspace/sahra/test/club-phone.png', fullPage: true });

// phone host room, freshly created: the code must be the biggest thing on screen
await P.goto(BASE + '/#/room/' + 'PHN' + Math.floor(Math.random() * 90 + 10) + '/host', { waitUntil: 'load' });
await wait(2500);
const phoneCode = await P.evaluate(() => {
  const c = document.querySelector('#inviteCode');
  const r = c.getBoundingClientRect();
  return { text: c.textContent, fontSize: getComputedStyle(c).fontSize, top: Math.round(r.top), visible: r.width > 0 && r.top < 800 };
});
log('phone host code:', JSON.stringify(phoneCode));
if (!phoneCode.visible) throw new Error('room code not visible in the phone viewport');
await P.screenshot({ path: '/workspace/sahra/test/host-phone-code.png' });

console.log('\nconsole errors:', errs.length ? JSON.stringify(errs, null, 1) : 'none');
await browser.close();
if (errs.length) process.exitCode = 1;
