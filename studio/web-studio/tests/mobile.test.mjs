// SPDX-License-Identifier: AGPL-3.0-only
// Timing adjustment and in-app browser detection.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {emptyProject, check, track} from '../src/core/project.mjs';
import * as E from '../src/core/edit.mjs';
import {isInApp} from '../src/ui/mobile.mjs';

test('timing adjustment stays within the source in both directions and returns to the original content', () => {
  const p = emptyProject('t'), id = p.tracks[1].id;
  E.addSource(p, 's', {frames: 48000, channels: 1}); E.addClip(p, id, 's', 0);
  const lag = c => c.at - c.offset;
  E.nudgeTrack(p, id, -960); check(p); assert.equal(lag(track(p, id).clips[0]), -960);
  E.nudgeTrack(p, id, 960); check(p); assert.equal(lag(track(p, id).clips[0]), 0);
  E.nudgeTrack(p, id, 960); check(p); assert.equal(lag(track(p, id).clips[0]), 960);
  E.nudgeTrack(p, id, -1e9); check(p);
});
test('detects in-app browsers', () => {
  const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ', and = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) ';
  for (const ua of [ios + 'Mobile/15E148 Twitter for iPhone/10.70', ios + 'Mobile/15E148', ios + 'Mobile/15E148 Instagram 350.0', ios + 'Version/18.1 Mobile/15E148 Safari/604.1 Line/14.1', and.replace('Pixel 8', 'Pixel 8; wv') + 'Version/4.0 Chrome/140.0 Mobile Safari/537.36']) assert.ok(isInApp(ua), ua);
  for (const ua of [ios + 'Version/18.1 Mobile/15E148 Safari/604.1', ios + 'CriOS/140.0 Mobile/15E148 Safari/604.1', and + 'Chrome/140.0.0.0 Mobile Safari/537.36', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15']) assert.ok(!isInApp(ua), ua);
});
test('timing fields are validated: a shared backup cannot inject text into the page', () => {
  for (const bad of ['<b>', NaN, 1e9]) { const p = emptyProject('t'); p.tracks[1].nudge = bad; assert.throws(() => check(p)); }
  const p = emptyProject('t'); p.tracks[1].nudge = -40; p.tracks[1].recorded = true; check(p);
});
