// Where the Cloudflare Worker that proxies Douban lives (see workers/shelf-proxy).
// Set to '' to turn it off; search then falls back to Bangumi only.
export const PROXY_BASE: string = 'https://shelf-proxy.eigh-bit.workers.dev';

/** Hosts whose images need the proxy (no CORS, or a Referer check). */
export const PROXIED_IMAGE_HOSTS = /(^|\.)(doubanio\.com|douban\.com|bgm\.tv|bangumi\.tv)$/;
