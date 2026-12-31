// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {readSizes, wheelStep} from '../src/ui/layout.mjs';
test('滾輪：往上放大、往下縮小，單次有上限', () => {
  assert.ok(wheelStep({deltaY: -100}) > 0 && wheelStep({deltaY: 100}) < 0);
  assert.equal(wheelStep({deltaY: -9999}), .2);
  assert.ok(Math.abs(wheelStep({deltaY: -3, deltaMode: 1}) - wheelStep({deltaY: -48})) < 1e-9);
});
test('滾輪：觸控板小量連續變化，水平滑動和 0 不算', () => {
  assert.ok(wheelStep({deltaY: -2}) > 0 && wheelStep({deltaY: -2}) < .01);
  assert.equal(wheelStep({deltaX: 9, deltaY: 3}), 0); assert.equal(wheelStep({deltaY: 0}), 0);
  assert.ok(wheelStep({deltaY: -2, ctrlKey: true}) > wheelStep({deltaY: -2}));
});
test('一格的滑鼠滾輪，量再小也有感', () => { assert.equal(wheelStep({deltaY: -4, wheelDeltaY: 120}), .1); assert.equal(wheelStep({deltaY: 4, wheelDeltaY: -120}), -.1);
  assert.ok(wheelStep({deltaY: -20, wheelDeltaY: 120}, false) < .04);
  globalThis.devicePixelRatio = 2; assert.equal(wheelStep({deltaY: -4, wheelDeltaY: 60}), .1); globalThis.devicePixelRatio = 1.5; assert.equal(wheelStep({deltaY: -4, wheelDeltaY: 80}), .1); delete globalThis.devicePixelRatio;
});
test('捏合也會報 120，不能當成一格', () => { assert.equal(wheelStep({deltaY: -2, ctrlKey: true, wheelDeltaY: 120}), .02); });
test('壞掉的紀錄當沒有', () => {
  assert.deepEqual(readSizes(null), {rows: {}});
  assert.deepEqual(readSizes({head: 'x', rack: NaN, lane: 90, rows: {a: 1.5, b: -1, c: null}, told: 1}), {lane: 90, rows: {a: 1.5}, told: true});
});
