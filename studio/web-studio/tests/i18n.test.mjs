// SPDX-License-Identifier: AGPL-3.0-only
// Both languages: complete keys, matching placeholders, no stray characters, and the detection order.
import test from 'node:test';
import assert from 'node:assert/strict';
import {LANGS} from '../../web/app/lang.mjs';
import {TOOLS} from '../src/core/tools.mjs';
import {LANG_ORDER, matchLang, pickLang} from '../src/core/lang.mjs';
import {STUDIO, TOOLTEXT, SITE} from '../src/ui/strings.mjs';
import {MOBILE} from '../src/ui/mobile-strings.mjs';
import {HELP} from '../src/ui/help.mjs';
import {privacyHtml} from '../src/ui/privacy.mjs';

const flat = (o, at = '') => typeof o === 'string' ? [[at, o]] : Object.entries(o).flatMap(([k, v]) => flat(v, `${at}.${k}`));
const holes = s => (s.match(/\{[a-c]\}/g) ?? []).sort().join();
const CJK = /[\u3000-\u30ff\u3400-\u9fff\uac00-\ud7af\uff01-\uff60]/, OTHER = /[\u3041-\u30fa\uac00-\ud7af]/;
for (const [name, table] of Object.entries({LANGS, STUDIO, TOOLTEXT, MOBILE, HELP})) test(`${name} exists in both languages`, () => {
  assert.deepEqual(Object.keys(table).sort(), [...LANG_ORDER].sort());
  const zh = new Map(flat(table['zh-TW'])), en = new Map(flat(table.en));
  // Tool parameters may be overridden in one language only, so they are checked separately.
  const keys = m => [...m.keys()].filter(k => !k.includes('.params.') || name === 'LANGS').sort();
  assert.deepEqual(keys(en), keys(zh));
  // sealName is artwork and identical in both languages.
  for (const [k, v] of en) { assert.equal(holes(v), holes(zh.get(k) ?? ''), `${k} placeholders`); if (k !== '.sealName') assert.doesNotMatch(v, k.startsWith('.zoom') ? /[\u3400-\u9fff]/ : CJK, `en${k}`); }
  for (const [k, v] of zh) { assert.doesNotMatch(v, OTHER, `zh-TW${k}`); if (name !== 'HELP') assert.ok(v.trim() && (en.get(k) ?? 'x').trim(), `${k} is empty`); }
});
test('every tool parameter is named in both languages', () => {
  for (const id of LANG_ORDER) for (const [tool, def] of Object.entries(TOOLS)) for (const p of def.params) { const k = p.id.replace(/\d+$/, ''); assert.ok(TOOLTEXT[id].tools[tool].params[k] ?? LANGS[id].tools[tool]?.params[k], `${id} ${tool}.${k}`); }
});
test('the privacy notice covers both kinds of storage in both languages', () => {
  for (const id of LANG_ORDER) { const t = privacyHtml(id, SITE); assert.match(t, /IndexedDB/); assert.match(t, /localStorage/); assert.doesNotMatch(t, OTHER); }
});
test('language detection order: URL, saved choice, browser preference, English', () => {
  for (const [want, got] of [['en-US', 'en'], ['zh-tw', 'zh-TW'], ['zh-Hant-HK', 'zh-TW'], ['zh-CN', 'zh-TW'], ['zh', 'zh-TW'], ['zh_TW', 'zh-TW'], ['ja-JP', null], ['ko', null], ['', null], [null, null]]) assert.equal(matchLang(want), got, String(want));
  assert.equal(pickLang('en', 'zh-TW', ['zh-TW']), 'en');
  assert.equal(pickLang(null, 'zh-TW', ['en']), 'zh-TW');
  assert.equal(pickLang('ja', 'xx', ['ja', 'zh-TW', 'en']), 'zh-TW');
  assert.equal(pickLang(null, null, ['ja-JP', 'ko']), 'en');
  assert.equal(pickLang(null, null, undefined), 'en');
});
