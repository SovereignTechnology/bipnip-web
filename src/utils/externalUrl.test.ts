import { safeExternalUrl } from './externalUrl';

describe('safeExternalUrl', () => {
  it('keeps http(s), mailto, lightning and nostr links', () => {
    expect(safeExternalUrl('https://example.com/x?y=1')).toBe('https://example.com/x?y=1');
    expect(safeExternalUrl('http://example.onion/path')).toBe('http://example.onion/path');
    expect(safeExternalUrl('mailto:alice@example.com')).toBe('mailto:alice@example.com');
    expect(safeExternalUrl('lightning:lnbc1abc')).toBe('lightning:lnbc1abc');
    expect(safeExternalUrl('nostr:npub1abc')).toBe('nostr:npub1abc');
  });

  it('rejects javascript:, data:, vbscript: and friends', () => {
    expect(safeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeExternalUrl('JavaScript:alert(1)')).toBeUndefined();
    expect(safeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(safeExternalUrl('vbscript:msgbox(1)')).toBeUndefined();
    expect(safeExternalUrl('file:///etc/passwd')).toBeUndefined();
    expect(safeExternalUrl('blob:https://x/y')).toBeUndefined();
  });

  it('rejects scheme-relative and garbage input', () => {
    expect(safeExternalUrl('//evil.example/x')).toBeUndefined();
    expect(safeExternalUrl('not a url')).toBeUndefined();
    expect(safeExternalUrl('')).toBeUndefined();
    expect(safeExternalUrl(undefined)).toBeUndefined();
    expect(safeExternalUrl('https://')).toBeUndefined();
  });

  it('trims surrounding whitespace and case-normalizes the scheme', () => {
    expect(safeExternalUrl('  https://example.com/  ')).toBe('https://example.com/');
    expect(safeExternalUrl('HTTPS://EXAMPLE.COM/')).toBe('HTTPS://EXAMPLE.COM/');
  });

  it('keeps same-origin paths the client ships (coordinator pgp keys)', () => {
    expect(safeExternalUrl('/static/federation/pgp/key.asc')).toBe(
      '/static/federation/pgp/key.asc',
    );
  });

  it('refuses paths that the URL parser turns into another host', () => {
    expect(safeExternalUrl('/\\evil.example/x')).toBeUndefined();
    expect(safeExternalUrl('/\t/evil.example/x')).toBeUndefined();
    expect(safeExternalUrl('/\n/evil.example/x')).toBeUndefined();
    // A path naming a placeholder host itself (CodeRabbit on #7).
    expect(safeExternalUrl('//same-origin.invalid/x')).toBeUndefined();
    expect(safeExternalUrl('//a.same-origin.invalid/x')).toBeUndefined();
    expect(safeExternalUrl('/\\a.same-origin.invalid/x')).toBeUndefined();
    expect(safeExternalUrl('/\t/b.same-origin.invalid/x')).toBeUndefined();
  });
});
