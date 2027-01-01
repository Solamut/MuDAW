// SPDX-License-Identifier: AGPL-3.0-only
// 分軌匯出：每軌一個等長的檔，不經過總輸出限幅。取點（tap）：
//   pre-fx      剪輯＋片段增益，效果器之前
//   pre-fader   效果器之後，音量與左右之前
//   post-fader  再加音量與左右，殘響回送自己一個檔；全部相加等於限幅前的混音
import {projectFrames, heard} from './project.mjs';
import {assemble} from './timeline.mjs';
import {trackChannels, trackKey} from './engine.mjs';
import {mixOf, reverbTail, reverbUsed} from './automation.mjs';

export const TAPS = ['pre-fx', 'pre-fader', 'post-fader'];
// skip：不匯出的原因，'mute'、'solo'（別軌在獨奏）、'clips'（片段都不出聲），或 null。
export function stemTracks(p) {
  const solo = p.tracks.some(t => t.solo && !t.mute);
  return p.tracks.filter(t => t.clips.length).map(track => ({track, skip: track.mute ? 'mute' : solo && !track.solo ? 'solo' : heard(track, p).clips.length ? null : 'clips'}));
}
// 有軌在送才有殘響回送這個檔。
const returns = (p, tap, only) => tap === 'post-fader' && (!only || only === REVERB) ? reverbUsed(p, stemTracks(p).filter(x => !x.skip).map(x => x.track)) : null;
export const REVERB = 'reverb';
// 看全部可匯出的軌，只匯出一軌時才會和整包裡的一樣長。
const stemFrames = (p, tap) => Math.max(projectFrames(p), ...(tap === 'pre-fx' ? [] : stemTracks(p).filter(x => !x.skip).map(x => JSON.parse(trackKey(x.track, p)).frames))) + (returns(p, tap) ? reverbTail(p.reverb, p.rate) : 0);
// 估計大小（位元組）。
export function stemBytes(p, tap, only = null) {
  const list = stemTracks(p).filter(x => !x.skip && (!only || x.track.id === only)).map(x => x.track), frames = stemFrames(p, tap);
  return list.reduce((n, t) => n + frames * 4 * (tap === 'post-fader' ? 2 : tap === 'pre-fader' ? trackChannels(t, p.sources) : Math.max(...heard(t, p).clips.map(c => p.sources[c.source].channels))), returns(p, tap, only) ? frames * 8 : 0);
}
// 每軌依序呼叫 onStem({track, frames, channels})、onChunk(聲道, at)…、onEnd()。回傳 {frames, count}；取消回傳 null。
export async function exportStems(engine, p, {tap, only = null, chunk = 65536, onStem, onChunk, onEnd = () => {}, progress = () => {}, stale = () => false}) {
  const list = stemTracks(p).filter(x => !x.skip && (!only || x.track.id === only)).map(x => x.track), dry = tap === 'pre-fx', back = returns(p, tap, only), total = list.length + (back ? 1 : 0);
  if (!total) return {frames: 0, count: 0};
  // 只等要匯出的軌，別軌出錯不該拖累。原音先留一份參照，免得中途被清掉。
  const all = stemTracks(p).filter(x => !x.skip).map(x => x.track), ids = new Set((back ? all : list).map(t => t.id)), sources = new Map(engine.sources);
  if (!dry && !await engine.settle(p, stale, ids)) return null;
  const frames = stemFrames(p, tap);
  for (const [k, t] of list.entries()) {
    const step = v => progress((k + v) / total);
    if (dry) {
      const clips = heard(t, p).clips, channels = Math.max(...clips.map(c => p.sources[c.source].channels)), src = Object.fromEntries(clips.map(c => [c.source, sources.get(c.source)]));
      onStem({track: t, frames, channels});
      for (let i = 0; i < frames; i += chunk) {
        const n = Math.min(chunk, frames - i);
        onChunk(assemble(clips.map(c => ({...c, at: c.at - i})), src, p.sources, n, channels, p.rate), i);
        step((i + n) / frames);
        await new Promise(r => setTimeout(r));
        if (stale()) return null;
      }
    } else {
      const post = tap === 'post-fader', channels = post ? 2 : trackChannels(t, p.sources);
      onStem({track: t, frames, channels});
      // 單聲道在正中間會降 3 dB，所以全擺左邊、只取左聲道，增益剛好是 1。
      const set = post ? {...mixOf(t), send: undefined} : {vol: 0, pan: channels === 1 ? -1 : 0};
      const r = await engine.mixDown(p, {tracks: [{id: t.id, mute: false, solo: false, ...set}], limiter: false, frames, chunk, stale, progress: step, onChunk: (l, rr, at) => onChunk(channels === 1 ? [l] : [l, rr], at)});
      if (!r) return null;
    }
    await onEnd();
    if (stale()) return null;
  }
  if (back) {
    onStem({track: null, frames, channels: 2});
    const r = await engine.mixDown(p, {tracks: all, limiter: false, reverb: back, busOnly: true, frames, chunk, stale, progress: v => progress((total - 1 + v) / total), onChunk: (l, r, at) => onChunk([l, r], at)});
    if (!r) return null;
    await onEnd();
    if (stale()) return null;
  }
  return {frames, count: total};
}
