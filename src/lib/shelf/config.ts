// Where the Cloudflare Worker that proxies Douban lives (see workers/shelf-proxy).
// Empty until the Worker is deployed; search then falls back to Bangumi only.
export const PROXY_BASE: string = '';

/** Hosts whose images need the proxy (no CORS, or a Referer check). */
export const PROXIED_IMAGE_HOSTS = /(^|\.)(doubanio\.com|douban\.com|bgm\.tv|bangumi\.tv)$/;
