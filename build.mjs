// Build: inline css + peerjs + app.js into a single self-contained index.html,
// and bundle src/api.js into dist/_worker.js (Pages Functions, advanced mode).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const dir = new URL('.', import.meta.url).pathname;
const css = readFileSync(dir + 'src/app.css', 'utf8');
const app = readFileSync(dir + 'src/app.js', 'utf8');
const peer = readFileSync(dir + 'src/peerjs.min.js', 'utf8');
const tpl = readFileSync(dir + 'src/index.template.html', 'utf8');
const api = readFileSync(dir + 'src/api.js', 'utf8');

const safe = (s) => s.replace(/<\/script/gi, '<\\/script');
const js = '/* peerjs 1.5.4 */\n' + safe(peer) + '\n/* app */\n' + safe(app);

let html = tpl.replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
html = html.replace('</head>', '<meta name="sahra-build" content="' + new Date().toISOString() + '">\n</head>');

mkdirSync(dir + 'dist', { recursive: true });
writeFileSync(dir + 'dist/index.html', html);

const worker = `/* Moza Party — Pages Functions (advanced mode): /api/* to the clubs API, everything else to static assets. */
${api}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return __api(request, env, url);
    }
    return env.ASSETS.fetch(request);
  }
};
`;
writeFileSync(dir + 'dist/_worker.js', worker);

console.log('dist/index.html', (html.length / 1024).toFixed(1) + ' KB');
console.log('dist/_worker.js', (worker.length / 1024).toFixed(1) + ' KB');
