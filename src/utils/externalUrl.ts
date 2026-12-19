/**
 * Outbound links the instance/coordinator hands us (contact URLs, third-party
 * order links) are untrusted input rendered into `href`/`window.open`.
 * Anything that is not http(s), mailto, lightning: or nostr: — most notably
 * javascript: and data: — is dropped instead of clicked. A same-origin
 * absolute path (`/static/...`) is kept.
 */
const ALLOWED_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'lightning:', 'nostr:']);
const SAME_ORIGIN_PROBES = ['https://a.same-origin.invalid', 'https://b.same-origin.invalid'];

export function safeExternalUrl(raw: string | null | undefined): string | undefined {
  if (raw == null) return undefined;
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  // A same-origin path the client ships itself (federation.json's `pgp` is
  // `/static/...`). It must stay on the origin it is resolved against, for
  // two different placeholder origins: `//host`, `/\host` and tab/newline
  // tricks, which the URL parser turns into another host, then fail at least
  // one of them, even when they name a placeholder host themselves.
  if (trimmed.startsWith('/')) {
    try {
      return SAME_ORIGIN_PROBES.every((base) => new URL(trimmed, base).origin === base)
        ? trimmed
        : undefined;
    } catch {
      return undefined;
    }
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (!ALLOWED_SCHEMES.has(url.protocol)) return undefined;
  if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname === '') {
    return undefined;
  }
  return trimmed;
}
