// SPDX-License-Identifier: AGPL-3.0-only
// 24-bit PCM WAV，寫法和 /try/ 相同。
export function wav24(channels, rate) {
  const ch = channels.length, frames = channels[0].length, size = frames * ch * 3;
  const out = new Uint8Array(44 + size + (size & 1)), head = new DataView(out.buffer);
  const word = (o, s) => [...s].forEach((c, i) => out[o + i] = c.charCodeAt(0));
  word(0, 'RIFF'); head.setUint32(4, 36 + size + (size & 1), true); word(8, 'WAVEfmt '); head.setUint32(16, 16, true);
  head.setUint16(20, 1, true); head.setUint16(22, ch, true); head.setUint32(24, rate, true);
  head.setUint32(28, rate * ch * 3, true); head.setUint16(32, ch * 3, true); head.setUint16(34, 24, true);
  word(36, 'data'); head.setUint32(40, size, true);
  let clipped = 0;
  for (let j = 0, o = 44; j < frames; ++j) for (let c = 0; c < ch; ++c) {
    const s = Math.round(channels[c][j] * 8388608), v = Math.max(-8388608, Math.min(8388607, s));
    if (v !== s) ++clipped;
    out[o++] = v; out[o++] = v >> 8; out[o++] = v >> 16;
  }
  return {bytes: out, clipped};
}
// 分段寫的版本：write(channels, at) 從第 at 個樣本填起。
export function wav24Writer(frames, ch, rate) {
  const size = frames * ch * 3, bytes = new Uint8Array(44 + size + (size & 1)), head = new DataView(bytes.buffer);
  const word = (o, s) => [...s].forEach((c, i) => bytes[o + i] = c.charCodeAt(0));
  word(0, 'RIFF'); head.setUint32(4, 36 + size + (size & 1), true); word(8, 'WAVEfmt '); head.setUint32(16, 16, true);
  head.setUint16(20, 1, true); head.setUint16(22, ch, true); head.setUint32(24, rate, true);
  head.setUint32(28, rate * ch * 3, true); head.setUint16(32, ch * 3, true); head.setUint16(34, 24, true);
  word(36, 'data'); head.setUint32(40, size, true);
  const w = {bytes, clipped: 0, write(channels, at) {
    for (let j = 0, o = 44 + at * ch * 3; j < channels[0].length; ++j) for (let c = 0; c < ch; ++c) {
      const s = Math.round(channels[c][j] * 8388608), v = Math.max(-8388608, Math.min(8388607, s));
      if (v !== s) ++w.clipped;
      bytes[o++] = v; bytes[o++] = v >> 8; bytes[o++] = v >> 16;
    }
  }};
  return w;
}
// 32-bit 浮點 WAV：超過 0 dBFS 不會被削掉。檔頭和內容分開，內容可以分段接。
export function floatHead(frames, ch, rate) {
  const out = new Uint8Array(58), v = new DataView(out.buffer), size = frames * ch * 4, word = (o, s) => [...s].forEach((c, i) => out[o + i] = c.charCodeAt(0));
  word(0, 'RIFF'); v.setUint32(4, 50 + size, true); word(8, 'WAVEfmt '); v.setUint32(16, 18, true); v.setUint16(20, 3, true); v.setUint16(22, ch, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * ch * 4, true); v.setUint16(32, ch * 4, true); v.setUint16(34, 32, true);
  word(38, 'fact'); v.setUint32(42, 4, true); v.setUint32(46, frames, true); word(50, 'data'); v.setUint32(54, size, true);
  return out;
}
export function floatBody(channels) {
  const ch = channels.length, n = channels[0].length, y = new Float32Array(n * ch);
  for (let c = 0; c < ch; ++c) for (let i = 0; i < n; ++i) y[i * ch + c] = channels[c][i];
  return new Uint8Array(y.buffer);
}
export function readWav24(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), ch = v.getUint16(22, true), rate = v.getUint32(24, true);
  const frames = v.getUint32(40, true) / ch / 3, out = Array.from({length: ch}, () => new Float32Array(frames));
  for (let j = 0, o = 44; j < frames; ++j) for (let c = 0; c < ch; ++c, o += 3) out[c][j] = ((bytes[o] | bytes[o + 1] << 8 | bytes[o + 2] << 16) << 8 >> 8) / 8388608;
  return {rate, channels: out};
}
