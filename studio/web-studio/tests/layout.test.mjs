// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {readSizes, wheelStep} from '../src/ui/layout.mjs';
test('wheel: up enlarges, down shrinks, and a single event is capped', () => {
  assert.ok(wheelStep({deltaY: -100}) > 0 && wheelStep({deltaY: 100}) < 0);
  assert.equal(wheelStep({deltaY: -9999}), .2);
  assert.ok(Math.abs(wheelStep({deltaY: -3, deltaMode: 1}) - wheelStep({deltaY: -48})) < 1e-9);
});
test('wheel: small trackpad deltas scale smoothly; horizontal and zero deltas are ignored', () => {
  assert.ok(wheelStep({deltaY: -2}) > 0 && wheelStep({deltaY: -2}) < .01);
  assert.equal(wheelStep({deltaX: 9, deltaY: 3}), 0); assert.equal(wheelStep({deltaY: 0}), 0);
  assert.ok(wheelStep({deltaY: -2, ctrlKey: true}) > wheelStep({deltaY: -2}));
});
test('a single mouse-wheel notch has a noticeable effect even with a small delta', () => { assert.equal(wheelStep({deltaY: -4, wheelDeltaY: 120}), .1); assert.equal(wheelStep({deltaY: 4, wheelDeltaY: -120}), -.1);
  assert.ok(wheelStep({deltaY: -20, wheelDeltaY: 120}, false) < .04);
  globalThis.devicePixelRatio = 2; assert.equal(wheelStep({deltaY: -4, wheelDeltaY: 60}), .1); globalThis.devicePixelRatio = 1.5; assert.equal(wheelStep({deltaY: -4, wheelDeltaY: 80}), .1); delete globalThis.devicePixelRatio;
});
test('a pinch also reports 120 and must not count as a notch', () => { assert.equal(wheelStep({deltaY: -2, ctrlKey: true, wheelDeltaY: 120}), .02); });
test('damaged preferences are ignored', () => {
  assert.deepEqual(readSizes(null), {rows: {}});
  assert.deepEqual(readSizes({head: 'x', rack: NaN, lane: 90, rows: {a: 1.5, b: -1, c: null}, told: 1}), {lane: 90, rows: {a: 1.5}, told: true});
});
