// SPDX-License-Identifier: AGPL-3.0-only
// 只做一件事：瀏覽器收得下 Brotli 時，改送建置時先壓好的那一份。
// 標頭有 no-transform（不讓 Cloudflare 往頁面塞分析腳本），所以 Cloudflare 也不會幫忙壓縮，要自己來。
// 不讀內容、不寫紀錄、不存任何東西；其他請求原封不動交給靜態檔案。
export default {
  async fetch(request, env) {
    const page = await env.ASSETS.fetch(request);
    const accepts = request.cf?.clientAcceptEncoding ?? request.headers.get('accept-encoding') ?? '';
    if (request.method !== 'GET' || page.status !== 200 || !/\bbr\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/i.test(accepts) || !page.headers.get('content-type')?.startsWith('text/html')) return page;
    const packed = await env.ASSETS.fetch(new URL('/daw/index.html.br', request.url));
    if (packed.status !== 200) return page;
    const headers = new Headers(page.headers);
    headers.set('content-encoding', 'br');
    headers.set('vary', 'accept-encoding');
    headers.delete('content-length');
    page.body?.cancel();
    return new Response(packed.body, {headers, encodeBody: 'manual'});
  }
};
