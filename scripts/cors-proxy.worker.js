/**
 * Cloudflare Worker — CORS proxy for FHIR terminology + limited resource
 * requests (Patient search, $populate).
 *
 * Deploy: wrangler (wrangler.toml, deploy-cors-proxy.yml) — it bundles ./cors-proxy-rules.js.
 * Usage:  GET https://<your-worker>.workers.dev/?url=<encoded-fhir-url>
 *
 * Only proxies HTTPS requests whose path ends in one of ALLOWED_PATHS (the
 * target host itself is not restricted, since users point at their own
 * arbitrary FHIR servers) and only for browsers on ALLOWED_ORIGINS, so other
 * sites can't ride this worker through a visitor's browser (the Origin check
 * is a browser-only guard: a script can send any Origin). Forwards an incoming
 * Authorization header upstream as-is (for OAuth-protected FHIR servers,
 * issue #63) — never logged, never stored.
 */

import { isAllowedTarget, MAX_BODY_BYTES, isAllowedOrigin, isAllowedMethod, isAllowedPort } from './cors-proxy-rules.js';

const MAX_REDIRECTS = 3;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');

    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders(origin) });
    }

    if (!isAllowedOrigin(origin)) return new Response('Origin not allowed', { status: 403 });
    const caller = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (env?.RATE_LIMITER && !(await env.RATE_LIMITER.limit({ key: caller })).success) {
      return new Response('Too many requests', { status: 429, headers: { ...corsHeaders(origin), 'Retry-After': '60' } });
    }
    const incoming = new URL(request.url);
    const target = incoming.searchParams.get('url');

    if (!target) {
      return new Response('Missing ?url= parameter', { status: 400, headers: corsHeaders(origin) });
    }

    let targetUrl;
    try {
      targetUrl = new URL(target);
    } catch {
      return new Response('Invalid URL', { status: 400, headers: corsHeaders(origin) });
    }

    // Security: only allow HTTPS and known FHIR paths
    if (targetUrl.protocol !== 'https:') {
      return new Response('Only HTTPS targets allowed', { status: 403, headers: corsHeaders(origin) });
    }
    if (!isAllowedMethod(request.method, targetUrl)) return new Response('Method not allowed', { status: 405, headers: corsHeaders(origin) });
    const pathOk = isAllowedTarget(targetUrl) && isAllowedPort(targetUrl);
    if (!pathOk) {
      return new Response('Target path not allowed', { status: 403, headers: corsHeaders(origin) });
    }

    try {
      const isBodyMethod = request.method !== 'GET' && request.method !== 'HEAD';
      const body0 = isBodyMethod ? await request.arrayBuffer() : undefined; // measured, not trusted from Content-Length
      if (body0 && body0.byteLength > MAX_BODY_BYTES) {
        return new Response('Request body too large', { status: 413, headers: corsHeaders(origin) });
      }
      let authHeader = request.headers.get('Authorization');
      let hopUrl = targetUrl;
      let method = request.method;
      let hopBody = body0;
      let upstream;
      for (let hop = 0; ; hop++) {
        upstream = await fetch(hopUrl.toString(), {
          method,
          redirect: 'manual',
          headers: {
            Accept: 'application/fhir+json',
            ...(authHeader ? { Authorization: authHeader } : {}),
            ...(hopBody ? { 'Content-Type': request.headers.get('Content-Type') || 'application/fhir+json' } : {}),
          },
          body: hopBody,
        });
        const location = upstream.status >= 300 && upstream.status < 400 ? upstream.headers.get('Location') : null;
        if (!location) break;
        // Each hop must pass the same rules; credentials never leave the original host.
        let next;
        try { next = new URL(location, hopUrl); } catch { return new Response('Bad redirect', { status: 502, headers: corsHeaders(origin) }); }
        if (hop >= MAX_REDIRECTS || next.protocol !== 'https:' || !isAllowedTarget(next) || !isAllowedPort(next)) {
          return new Response('Redirect not allowed', { status: 502, headers: corsHeaders(origin) });
        }
        if (next.host !== hopUrl.host) {
          authHeader = null;
          if (hopBody && upstream.status >= 307) return new Response('Redirect not allowed', { status: 502, headers: corsHeaders(origin) }); // 307/308 would resend the body to another host
        }
        if (upstream.status === 303 || ((upstream.status === 301 || upstream.status === 302) && method === 'POST')) {
          method = 'GET'; hopBody = undefined;
        }
        hopUrl = next;
      }

      const body        = await upstream.arrayBuffer();
      const contentType = upstream.headers.get('Content-Type') || 'application/fhir+json';

      return new Response(body, {
        status:  upstream.status,
        // whatever the target sends must not run as a page of the proxy
        headers: { ...corsHeaders(origin), 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "sandbox; default-src 'none'" },
      });
    } catch (err) {
      return new Response('Upstream error', { status: 502, headers: corsHeaders(origin) });
    }
  },
};

// Only allowlisted origins get Access-Control-Allow-Origin reflected back.
function corsHeaders(origin) {
  const allowed = isAllowedOrigin(origin);
  return {
    ...(allowed ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept, Content-Type, Authorization',
    Vary: 'Origin',
  };
}
