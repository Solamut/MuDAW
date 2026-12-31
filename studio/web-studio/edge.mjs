// SPDX-License-Identifier: AGPL-3.0-only
// 瀏覽器收得下 Brotli 時，改送建置時壓好的那一份；其他請求原樣交給靜態檔案。
// no-transform 讓 Cloudflare 不能塞分析腳本，也因此不會幫忙壓縮，要自己來。
// 不寫紀錄、不存任何東西。
export default {
  async fetch(request, env) {
    const page = await env.ASSETS.fetch(request), path = new URL(request.url).pathname;
    if (page.status !== 200) return page;
    const fx = /^\/daw\/fx\/[\w-]+\.js$/.test(path), headers = new Headers(page.headers);
    // 檔名帶內容雜湊，下載過就不用再問。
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
