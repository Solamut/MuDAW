// SPDX-License-Identifier: AGPL-3.0-only
// 每款效果器的面板怎麼排、參數叫什麼。名稱用業界寫法，中英並列，查教學時對得上。
// groups：一欄一組；faders：直立推桿（left 疊在輸入錶上）；listen：只給監聽的開關；meters：要顯示的錶。
export const PANELS = {
  hush: {groups: [['amount', 'protect', 'level']], meters: ['in', 'gr']},
  click: {groups: [['repair', 'plosive', 'sensitivity']], meters: ['in', 'gr', 'out'], listen: 'listen'},
  room: {groups: [['amount', 'protect']], meters: ['in', 'gr', 'out']},
  magnet: {groups: [['root', 'scale', 'speed', 'elastic', 'sustain'], ['shift', 'pitch', 'formant', 'shiftmix']], keys: true},
  ride: {groups: [['target', 'range', 'speed'], ['floor', 'voice']], meters: ['in', 'out']},
  eq: {bands: true, right: ['output'], meters: ['out']},
  ess: {groups: [['amount', 'sense', 'freq'], ['release', 'bias']], meters: ['in', 'gr', 'out'], listen: 'listen'},
  glue: {left: 'threshold', groups: [['ratio', 'knee', 'attack', 'release', 'auto'], ['precomp', 'rms', 'lowcut', 'highcut', 'makeup']], right: ['wet', 'dry'], meters: ['in', 'gr', 'out'], listen: 'listen'},
  space: {groups: [['size', 'decay', 'predelay', 'brightness'], ['lowcut', 'highcut', 'width']], right: ['wet', 'dry'], meters: ['out']},
  push: {groups: [['drive', 'ceiling'], ['release', 'key']], meters: ['in', 'gr', 'out']}
};
// 總覽卡片上放哪幾顆旋鈕；等化看開了哪幾段。
const MAIN = {hush: ['amount', 'protect'], click: ['repair', 'plosive'], room: ['amount', 'protect'], magnet: ['speed', 'elastic'], ride: ['target', 'range'], ess: ['amount', 'sense'], glue: ['threshold', 'ratio', 'attack'], space: ['size', 'decay', 'wet'], push: ['drive', 'ceiling']};
export function mainParams(s) {
  if (s.id !== 'eq') return MAIN[s.id];
  const lit = [1, 2, 3, 4, 5, 6, 7, 8].filter(i => s.values['on' + i] && !NO_GAIN.has(s.values['type' + i]));
  return lit.length ? lit.slice(-3).map(i => 'gain' + i) : ['output'];
}
// 加效果器的分類。
export const KINDS = {repair: ['hush', 'click', 'room'], pitch: ['magnet'], dynamics: ['ride', 'ess', 'glue', 'push'], tone: ['eq'], space: ['space']};
// [中文, 英文]。中文面板兩個都寫，英文只寫英文。
const N = {
  hush: {amount: ['降噪量', 'Reduction'], protect: ['人聲保護', 'Voice protect'], level: ['底噪上限', 'Noise ceiling']},
  click: {repair: ['修復量', 'Repair'], plosive: ['噴麥', 'De-plosive'], sensitivity: ['靈敏度', 'Sensitivity']},
  room: {amount: ['去除量', 'Reduction'], protect: ['人聲保護', 'Voice protect']},
  magnet: {root: ['調', 'Key'], scale: ['音階', 'Scale'], speed: ['修音速度', 'Retune'], elastic: ['保留滑音', 'Humanize'], sustain: ['長音穩定', 'Sustain'], shift: ['移調', 'Shift'], pitch: ['半音', 'Pitch'], formant: ['共振峰', 'Formant'], shiftmix: ['混合', 'Mix'], key: ['允許的音', 'Notes']},
  ride: {target: ['目標', 'Target'], range: ['範圍', 'Range'], speed: ['反應時間', 'Speed'], floor: ['不處理以下', 'Gate'], voice: ['人聲判定', 'Voice detect']},
  eq: {on: ['啟用', 'On'], freq: ['頻率', 'Freq'], gain: ['增益', 'Gain'], q: ['寬度', 'Q'], type: ['形狀', 'Type'], range: ['動態量', 'Dyn range'], threshold: ['動態門檻', 'Dyn thresh'], output: ['輸出', 'Output']},
  ess: {amount: ['最多壓', 'Range'], sense: ['靈敏度', 'Sensitivity'], freq: ['中心頻率', 'Freq'], release: ['釋放', 'Release'], bias: ['偏高低', 'Tilt']},
  glue: {amount: ['強度', 'Amount'], mix: ['混合', 'Mix'], direct: ['直接', 'Direct'], threshold: ['門檻', 'Threshold'], ratio: ['比例', 'Ratio'], knee: ['拐點', 'Knee'], attack: ['起音', 'Attack'], release: ['釋放', 'Release'], auto: ['自動釋放', 'Auto rel'], precomp: ['提前', 'Pre-comp'], rms: ['平均時間', 'RMS size'], lowcut: ['偵測低切', 'Det HPF'], highcut: ['偵測高切', 'Det LPF'], makeup: ['自動補償', 'Auto makeup'], wet: ['Wet', 'Wet'], dry: ['Dry', 'Dry']},
  space: {size: ['空間', 'Room size'], decay: ['殘響', 'Decay'], distance: ['遠近', 'Distance'], predelay: ['預延遲', 'Pre-delay'], brightness: ['亮度', 'Damping'], lowcut: ['低切', 'HPF'], highcut: ['高切', 'LPF'], width: ['寬度', 'Width'], direct: ['直接', 'Direct'], wet: ['Wet', 'Wet'], dry: ['Dry', 'Dry']},
  push: {drive: ['推入', 'Drive'], ceiling: ['上限', 'Ceiling'], release: ['釋放', 'Release'], key: ['側鏈', 'Side-chain']}
};
export const paramNames = (tool, lang) => Object.fromEntries(Object.entries(N[tool]).map(([k, [zh, en]]) => [k, lang === 'en' || zh === en ? en : `${zh} ${en}`]));
export const EQ_TYPES = {'zh-TW': ['鐘形 Bell', '低架 Low shelf', '高架 High shelf', '低切 High pass', '高切 Low pass', '帶阻 Notch', '帶通 Band pass'], en: ['Bell', 'Low shelf', 'High shelf', 'High pass', 'Low pass', 'Notch', 'Band pass']};
// 等化的這幾種形狀沒有增益。
export const NO_GAIN = new Set([3, 4, 5, 6]);

const OFF = {wet: -60, dry: -60};
export function formatValue(p, v) {
  if (p.id in OFF && v <= OFF[p.id]) return '-inf';
  if (p.id === 'ratio' && v >= 99.95) return '∞:1';
  if (p.id === 'highcut' && v >= 19999) return 'Off';
  if (p.unit === 'Hz') return v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 1 : 2)} kHz` : `${v < 100 ? v.toFixed(1) : Math.round(v)} Hz`;
  const dec = p.step >= 1 ? 0 : p.step >= .1 ? 1 : 2, x = Number(v).toFixed(dec), sign = v > 0 && Number(x) && /^(gain|pitch|formant|range|bias|output|wet|dry)/.test(p.id) ? '+' : '';
  return `${sign}${Number(x) === 0 ? x.replace('-', '') : x}${p.unit === ':1' ? ':1' : p.unit ? ` ${p.unit}` : ''}`;
}
// 直接輸入：3.6k、3600 Hz、-inf、∞、4:1 都看得懂；看不懂回傳 null。
export function parseValue(p, text) {
  const s = String(text).trim().toLowerCase().replace(/[−–]/g, '-').replace(/,/g, '.');
  if (p.id in OFF && /^-?\s*(inf|∞|off)/.test(s)) return OFF[p.id];
  if (p.id === 'ratio' && /^(inf|∞)/.test(s)) return p.max;
  if (p.id === 'highcut' && s === 'off') return p.max;
  const m = s.match(/^([+-]?\d*\.?\d+)\s*(k|ms|s)?/);
  if (!m) return null;
  let v = Number(m[1]);
  if (p.unit === 'Hz' && m[2] === 'k') v *= 1000;
  if (p.unit === 'ms' && m[2] === 's') v *= 1000;
  if (p.unit === 's' && m[2] === 'ms') v /= 1000;
  return Math.max(p.min, Math.min(p.max, p.step >= 1 && p.type !== 'log' ? Math.round(v) : v));
}
// 滑桿 0–1000：頻率、時間和比例用對數，低的那端才調得細。
const curve = p => p.type === 'log' ? 'log' : ['attack', 'release', 'precomp', 'rms'].includes(p.id) || (p.id === 'ratio') || /^q\d/.test(p.id) ? 'pow' : 'lin';
export function toPos(p, v) {
  const c = curve(p);
  if (c === 'log') return 1000 * Math.log(v / p.min) / Math.log(p.max / p.min);
  const u = (v - p.min) / (p.max - p.min);
  return 1000 * (c === 'pow' ? Math.cbrt(u) : u);
}
export function fromPos(p, x) {
  const c = curve(p), u = Math.max(0, Math.min(1, x / 1000));
  const v = c === 'log' ? p.min * (p.max / p.min) ** u : p.min + (p.max - p.min) * (c === 'pow' ? u ** 3 : u);
  const step = c === 'lin' ? p.step : v >= 1000 ? 10 : v >= 100 ? 1 : p.step;
  return Math.max(p.min, Math.min(p.max, Math.round(v / step) * step));
}
// 同款有兩個以上才加編號：壓縮 1、壓縮 2。編號跟著那一個走，換順序不會變。
export const fxName = (chain, s, fn) => chain.filter(x => x.id === s.id).length > 1 ? `${fn} ${s.key?.split('-')[1] ?? 1}` : fn;
