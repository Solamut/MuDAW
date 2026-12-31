// SPDX-License-Identifier: AGPL-3.0-only
// 備用：有些瀏覽器設定不讓 file:// 用麥克風或存草稿，這時用本機伺服器開（只聽 127.0.0.1，不對外）。
// 用法（在 studio/ 執行）：node web-studio/serve.mjs → 開 http://localhost:8765/
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const dist = new URL('dist/', import.meta.url), port = Number(process.env.PORT ?? 8765);
createServer((req, res) => {
  // 只有首頁和 fx/ 裡用到才下載的效果器，其他一律沒有。
  const path = req.url.split('?')[0], fx = path.match(/^\/(fx\/[\w-]+\.js)$/)?.[1];
  let body = null;
  if (fx || path === '/' || path === '/index.html') try { body = readFileSync(fileURLToPath(new URL(fx ?? 'index.html', dist))); } catch { /* 還沒建置，或是舊版的檔名 */ }
  if (!body) { res.writeHead(404).end(); return; }
  res.writeHead(200, {'content-type': `${fx ? 'text/javascript' : 'text/html'}; charset=utf-8`, 'cache-control': 'no-store'}).end(body);
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`));
