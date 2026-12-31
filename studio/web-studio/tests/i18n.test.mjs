// SPDX-License-Identifier: AGPL-3.0-only
// 只有繁體中文和英文：欄位齊全、大括號一致、沒有混到別的文字，以及語言偵測的先後。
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
for (const [name, table] of Object.entries({LANGS, STUDIO, TOOLTEXT, MOBILE, HELP})) test(`${name} 兩語齊全`, () => {
  assert.deepEqual(Object.keys(table).sort(), [...LANG_ORDER].sort());
  const zh = new Map(flat(table['zh-TW'])), en = new Map(flat(table.en));
  // 工具參數可以只改其中一語，沒改的用 LANGS 的名稱，所以分開檢查
  const keys = m => [...m.keys()].filter(k => !k.includes('.params.') || name === 'LANGS').sort();
  assert.deepEqual(keys(en), keys(zh));
  // sealName 是官印的圖案，兩語都蓋同一個
  for (const [k, v] of en) { assert.equal(holes(v), holes(zh.get(k) ?? ''), `${k} 大括號`); if (k !== '.sealName') assert.doesNotMatch(v, k.startsWith('.zoom') ? /[\u3400-\u9fff]/ : CJK, `en${k}`); }
  for (const [k, v] of zh) { assert.doesNotMatch(v, OTHER, `zh-TW${k}`); if (name !== 'HELP') assert.ok(v.trim() && (en.get(k) ?? 'x').trim(), `${k} 是空的`); }
});
test('每個工具參數兩語都有名稱', () => {
  for (const id of LANG_ORDER) for (const [tool, def] of Object.entries(TOOLS)) for (const p of def.params) { const k = p.id.replace(/\d+$/, ''); assert.ok(TOOLTEXT[id].tools[tool].params[k] ?? LANGS[id].tools[tool]?.params[k], `${id} ${tool}.${k}`); }
});
test('隱私說明：兩語都寫到兩種儲存方式', () => {
  for (const id of LANG_ORDER) { const t = privacyHtml(id, SITE); assert.match(t, /IndexedDB/); assert.match(t, /localStorage/); assert.doesNotMatch(t, OTHER); }
});
test('語言偵測：網址、上次選的、瀏覽器偏好、英文', () => {
  for (const [want, got] of [['en-US', 'en'], ['zh-tw', 'zh-TW'], ['zh-Hant-HK', 'zh-TW'], ['zh-CN', 'zh-TW'], ['zh', 'zh-TW'], ['zh_TW', 'zh-TW'], ['ja-JP', null], ['ko', null], ['', null], [null, null]]) assert.equal(matchLang(want), got, String(want));
  assert.equal(pickLang('en', 'zh-TW', ['zh-TW']), 'en');
  assert.equal(pickLang(null, 'zh-TW', ['en']), 'zh-TW');
  assert.equal(pickLang('ja', 'xx', ['ja', 'zh-TW', 'en']), 'zh-TW');
  assert.equal(pickLang(null, null, ['ja-JP', 'ko']), 'en');
  assert.equal(pickLang(null, null, undefined), 'en');
});
