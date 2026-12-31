// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import edge from '../edge.mjs';

const html = {'content-type': 'text/html', 'cache-control': 'no-cache, no-transform', 'x-frame-options': 'DENY', etag: '"a"'};
const env = (page = () => new Response('<p>原文</p>', {headers: html}), packed = () => new Response('BR')) => ({ASSETS: {fetch: async r => String(r.url ?? r).endsWith('.br') ? packed() : page()}});
const ask = (accept, init = {}) => new Request('https://mujiu.solamut.com/daw/', {headers: accept ? {'accept-encoding': accept} : {}, ...init});

test('clients accepting br receive the precompressed file with security headers intact', async () => {
  const r = await edge.fetch(ask('gzip, br'), env());
  assert.equal(await r.text(), 'BR');
  assert.equal(r.headers.get('content-encoding'), 'br');
  for (const k of ['cache-control', 'x-frame-options', 'etag']) assert.equal(r.headers.get(k), html[k]);
});
test('no br support, HEAD, 304, 404 or a missing compressed file: the response passes through unchanged', async () => {
  for (const a of ['', 'gzip', 'br;q=0', 'gzip, br;q=0.0']) assert.equal(await (await edge.fetch(ask(a), env())).text(), '<p>原文</p>', a);
  assert.equal((await edge.fetch(ask('br', {method: 'HEAD'}), env())).headers.get('content-encoding'), null);
  for (const status of [304, 404]) assert.equal((await edge.fetch(ask('br'), env(() => new Response(null, {status, headers: html})))).status, status);
  assert.equal(await (await edge.fetch(ask('br'), env(undefined, () => new Response(null, {status: 404})))).text(), '<p>原文</p>');
});
test('effects: served precompressed with an immutable cache; missing files return 404', async () => {
  const js = () => new Response('原', {headers: {'content-type': 'text/javascript', 'cache-control': 'no-cache, no-transform'}}), at = a => new Request('https://mujiu.solamut.com/daw/fx/eq-0123456789ab.js', {headers: {'accept-encoding': a}});
  for (const [a, text, enc] of [['br', 'BR', 'br'], ['gzip', '原', null]]) {
    const r = await edge.fetch(at(a), env(js)); assert.equal(await r.text(), text); assert.equal(r.headers.get('content-encoding'), enc);
    assert.match(r.headers.get('cache-control'), /immutable/); assert.equal(r.headers.get('content-type'), 'text/javascript');
  }
  const gone = await edge.fetch(at('br'), env(() => new Response('', {status: 404, headers: {'cache-control': 'no-cache'}})));
  assert.equal(gone.status, 404); assert.doesNotMatch(gone.headers.get('cache-control'), /immutable/);
});
