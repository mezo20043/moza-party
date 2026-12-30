import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
const p = await b.newPage();
await p.goto('https://example.com', { waitUntil: 'domcontentloaded' });
const res = await p.evaluate(async () => {
  const servers = [
    { label: 'openrelay:80', urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
    { label: 'openrelay:443', urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
    { label: 'openrelay:tcp443', urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
    { label: 'cf-stun', urls: 'stun:stun.cloudflare.com:3478' }
  ];
  const out = [];
  for (const s of servers) {
    const pc = new RTCPeerConnection({ iceServers: [s], iceTransportPolicy: s.label.startsWith('cf') ? 'all' : 'relay' });
    pc.createDataChannel('x');
    const cands = [];
    const done = new Promise((resolve) => {
      pc.onicecandidate = (e) => {
        if (!e.candidate) return resolve();
        cands.push(e.candidate.candidate);
      };
      setTimeout(resolve, 6000);
    });
    await pc.setLocalDescription(await pc.createOffer());
    await done;
    out.push({ label: s.label, relay: cands.some((c) => c.includes('typ relay')), count: cands.length, sample: cands[0] ? cands[0].slice(0, 60) : '' });
    pc.close();
  }
  return out;
});
console.log(JSON.stringify(res, null, 1));
await b.close();
