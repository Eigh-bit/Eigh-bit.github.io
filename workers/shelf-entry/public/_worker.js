// Cloudflare service binding keeps all credentials and authorization in the
// original Worker. No user-provided destination, origin rewriting or redirects.
export default {
  async fetch(request, env) {
    if (request.headers.get('origin') !== 'https://eigh-bit.github.io') {
      return new Response('Forbidden', { status: 403 });
    }
    if (!env.EDITOR) return new Response('Unavailable', { status: 503 });
    return env.EDITOR.fetch(request);
  },
};
