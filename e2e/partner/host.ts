/**
 * What the release host adds around the portal (server/partner/web-host.ts on release/partner-web),
 * so the browser tests run under the same rules. Keep the two in step.
 */
export const HOST_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
}
/** The host's own route: whether a code could be sent at all. */
export const AVAILABILITY = '/partner/v1/availability'
