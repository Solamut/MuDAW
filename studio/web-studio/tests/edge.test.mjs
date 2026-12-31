// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import edge from '../edge.mjs';

const html = {'content-type': 'text/html', 'cache-control': 'no-cache, no-transform', 'x-frame-options': 'DENY', etag: '"a"'};
const env = (page = () => new Response('<p>原文</p>', {headers: html}), packed = () => new Response('BR')) => ({ASSETS: {fetch: async r => String(r.url ?? r).endsWith('.br') ? packed() : page()}});
const ask = (accept, init = {}) => new Request('https://mujiu.solamut.com/daw/', {headers: accept ? {'accept-encoding': accept} : {}, ...init});

test('收得下 br：送壓好的那份，安全標頭照舊', async () => {
  const r = await edge.fetch(ask('gzip, br'), env());
  assert.equal(await r.text(), 'BR');
  assert.equal(r.headers.get('content-encoding'), 'br');
  for (const k of ['cache-control', 'x-frame-options', 'etag']) assert.equal(r.headers.get(k), html[k]);
});
test('收不下 br、HEAD、304、404、壓好的檔不見：原封不動', async () => {
  for (const a of ['', 'gzip', 'br;q=0', 'gzip, br;q=0.0']) assert.equal(await (await edge.fetch(ask(a), env())).text(), '<p>原文</p>', a);
  assert.equal((await edge.fetch(ask('br', {method: 'HEAD'}), env())).headers.get('content-encoding'), null);
  for (const status of [304, 404]) assert.equal((await edge.fetch(ask('br'), env(() => new Response(null, {status, headers: html})))).status, status);
  assert.equal(await (await edge.fetch(ask('br'), env(undefined, () => new Response(null, {status: 404})))).text(), '<p>原文</p>');
});
