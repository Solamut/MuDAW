// SPDX-License-Identifier: AGPL-3.0-only
// Shared browser-test setup: headless, muted, with a fake microphone.
// Requires Playwright: npm i --no-save playwright, or set PW to a playwright-core path.
// BROWSER=path to an executable; defaults to Playwright's Chromium.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execSync} from 'node:child_process';
const pw = createRequire(import.meta.url)(process.env.PW ?? 'playwright');

const memoryUsed = () => {
  try {
    if (process.platform === 'darwin') return 100 - Number(execSync('memory_pressure', {stdio: ['ignore', 'pipe', 'ignore']}).toString().match(/free percentage: (\d+)/)[1]);
    if (process.platform === 'linux') { const m = readFileSync('/proc/meminfo', 'utf8'), g = k => Number(m.match(new RegExp(`${k}:\\s+(\\d+)`))[1]); return 100 - g('MemAvailable') / g('MemTotal') * 100; }
  } catch { /* Memory usage is unavailable; ignore. */ }
  return 0;
};
// ENGINE=webkit approximates iPhone; it has no fake microphone.
export async function launch() {
  const browser = process.env.ENGINE === 'webkit' ? await pw.webkit.launch({headless: true}) : await pw.chromium.launch({executablePath: process.env.BROWSER, headless: true,
    args: ['--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']});
  const close = browser.close.bind(browser);
  const dog = setInterval(() => { const used = memoryUsed(); if (used >= Number(process.env.WATCHDOG ?? 92)) { console.log(`System memory usage reached ${used}%; closing the browser`); close().catch(() => {}); } }, 3000);
  browser.close = async () => { clearInterval(dog); await close(); };
  return browser;
}
// Records every connection; only the page and fx/ are allowed. down: simulates unavailable effect downloads.
// The test build only loads effects from 127.0.0.1.
export async function serve() {
  const root = resolve('web-studio/dist'), hits = [];
  const server = createServer(async (q, r) => { hits.push(`${q.method} ${q.url}`); 
    const fx = q.url.match(/^\/(fx\/[\w-]+\.js)$/)?.[1];
    if (fx && api.down) { r.statusCode = 503; return r.end(); }
    if (fx && api.slow) await new Promise(ok => setTimeout(ok, api.slow));
    r.setHeader('content-type', fx ? 'text/javascript' : 'text/html; charset=utf-8');
    try { r.end(readFileSync(resolve(root, fx ?? 'index.html'))); } catch { r.statusCode = 404; r.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const api = {hits, down: false, slow: 0, url: (q = '') => `http://127.0.0.1:${server.address().port}/?mute&lang=zh-TW${q}`, close: () => server.close(), unref: () => server.unref()};
  return api;
}
