// SPDX-License-Identifier: AGPL-3.0-only
// 介面只有繁體中文和英文。順序：網址的 ?lang=、上次在設定選的、瀏覽器偏好（照順序找第一個有支援的），都沒有就用英文。
export const LANG_ORDER = ['zh-TW', 'en'];
export function matchLang(want) {
  const s = String(want ?? '').trim().toLowerCase().replace(/_/g, '-');
  return /^zh(-|$)/.test(s) ? 'zh-TW' : /^en(-|$)/.test(s) ? 'en' : null;
}
export const pickLang = (asked, saved, prefers) => matchLang(asked) ?? matchLang(saved) ?? [...prefers ?? []].map(matchLang).find(Boolean) ?? 'en';
