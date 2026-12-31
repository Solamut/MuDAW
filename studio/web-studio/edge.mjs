// SPDX-License-Identifier: AGPL-3.0-only
// 只做一件事：瀏覽器收得下 Brotli 時，改送建置時先壓好的那一份（首頁和 fx/ 裡的效果器）。
// 標頭有 no-transform（不讓 Cloudflare 往頁面塞分析腳本），所以 Cloudflare 也不會幫忙壓縮，要自己來。
// 不讀內容、不寫紀錄、不存任何東西；其他請求原封不動交給靜態檔案。
export default {
  async fetch(request, env) {
    const page = await env.ASSETS.fetch(request), path = new URL(request.url).pathname;
    if (page.status !== 200) return page;
    const fx = /^\/daw\/fx\/[\w-]+\.js$/.test(path), headers = new Headers(page.headers);
    // 檔名帶內容雜湊：下載過一次就不用再問。
    if (fx) headers.set('cache-control', 'public, max-age=31536000, immutable, no-transform');
    const plain = () => fx ? new Response(page.body, {headers}) : page;
    const accepts = request.cf?.clientAcceptEncoding ?? request.headers.get('accept-encoding') ?? '';
    if (request.method !== 'GET' || !/\bbr\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/i.test(accepts) || !(fx || page.headers.get('content-type')?.startsWith('text/html'))) return plain();
    const packed = await env.ASSETS.fetch(new URL(fx ? `${path}.br` : '/daw/index.html.br', request.url));
    if (packed.status !== 200) return plain();
    headers.set('content-encoding', 'br');
    headers.set('vary', 'accept-encoding');
    headers.delete('content-length');
    page.body?.cancel();
    return new Response(packed.body, {headers, encodeBody: 'manual'});
  }
};
