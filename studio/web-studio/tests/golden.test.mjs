// SPDX-License-Identifier: AGPL-3.0-only
// Projects saved by earlier releases must keep sounding the same.
// golden.json holds hashes of the output of the cores shipped at 563e498, using only settings those cores accepted.
// It includes EQ bands whose gain plus dynamic range runs past the internal +24 / -30 dB limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {load, Tool} from '../../web/host.mjs';
import {voice} from '../../web/signal.mjs';
import {TOOLS} from '../src/core/tools.mjs';
import {migrate, emptyProject} from '../src/core/project.mjs';
import {TrackRenderer} from '../src/core/render.mjs';
import {modules} from './helpers.mjs';

const R = 48000, golden = JSON.parse(readFileSync(new URL('golden.json', import.meta.url)));
const core = id => readFileSync(`build-web/${id}-simd.wasm`);

test('cores reproduce the output of the previous release bit for bit', async () => {
  for (const {id, set, hash} of golden) {
    const t = new Tool(await load(core(id)), id);
    t.set(set); t.prepare(R, 512, 2);
    const x = voice(R, 2, 1.5);
    t.run(x); t.close();
    const h = createHash('sha256');
    for (const c of x) h.update(new Uint8Array(c.buffer, c.byteOffset, c.byteLength));
    assert.equal(h.digest('hex').slice(0, 16), hash, `${id} ${JSON.stringify(set)}`);
  }
});

test('migrated projects render the same sound', async () => {
  const run = slots => new TrackRenderer(modules).run({rate: R, audio: voice(R, 2, 3), slots, input: 'x', gain: 1.5}, () => false);
  for (const {id, set} of golden.filter(c => c.id === 'glue' || c.id === 'space')) {
    const old = emptyProject();
    old.version = 1; old.tracks[1].chain = [{id, on: true, values: set}];
    const values = migrate(JSON.stringify(old)).tracks[1].chain[0].values, a = await run([{id, set}]), b = await run([{id, set: values}]);
    let worst = 0;
    a.audio.forEach((x, c) => { for (let i = 0; i < x.length; ++i) worst = Math.max(worst, Math.abs(x[i] - b.audio[c][i])); });
    // A side mixed below 0.1 % becomes fully off, which stays under -60 dBFS.
    const edge = id === 'glue' && (set.mix < .2 || set.mix > 99.8);
    assert.ok(worst < (edge ? 1e-3 : 1e-6), `${id} differs by ${worst} for ${JSON.stringify(set)}`);
  }
});

test('the parameter table matches the cores', async () => {
  for (const [id, def] of Object.entries(TOOLS)) {
    const t = new Tool(await load(core(id)), id), real = new Map(t.params.map(p => [p[0], p]));
    for (const p of def.params) {
      const r = real.get(p.id);
      assert.ok(r, `${id}.${p.id} is not in the core`);
      const nums = r.filter(v => typeof v === 'number').slice(0, 3);
      [p.min, p.max, p.def].forEach((v, i) => assert.ok(Math.abs(v - nums[i]) < 1e-3, `${id}.${p.id}: table ${[p.min, p.max, p.def]}, core ${nums}`));
    }
    t.close();
  }
});

test('one-tap measures the input gain unless it was set by hand', async () => {
  const E = await import('../src/core/edit.mjs'), p = emptyProject(), t = p.tracks[1];
  E.addTool(p, t.id, 'glue'); assert.equal(t.input, 0);
  E.applyPreset(p, t.id, 'cloud', 16); assert.equal(t.input, 16, 'an effect added first must not block the measurement');
  E.applyPreset(p, t.id, 'rain', 12); assert.equal(t.input, 12);
  Object.assign(t, {input: 3, inputSet: true}); E.applyPreset(p, t.id, 'cloud', 9); assert.equal(t.input, 3);
  const old = emptyProject(), o = old.tracks[1]; o.chain = t.chain; E.applyPreset(old, o.id, 'cloud', 9); assert.equal(o.input, undefined, 'older tracks stay automatic');
});

test('separate gestures are separate undo steps', async () => {
  const {Doc} = await import('../src/core/doc.mjs'), d = new Doc(emptyProject()), set = (v, end = true) => { d.change('p', p => { p.tracks[1].vol = v; }, 'same'); if (end) d.settle(); };
  set(1, false); set(3); set(-5); set(0);
  d.undo(); assert.equal(d.project.tracks[1].vol, -5); d.undo(); assert.equal(d.project.tracks[1].vol, 3); d.undo(); assert.equal(d.project.tracks[1].vol, 0);
});
