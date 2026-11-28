// Idempotency keys for writes (UUID v4). crypto.randomUUID exists only in secure contexts (HTTPS, localhost): served
// over plain HTTP on a public address, such as the one-VM demo, it is undefined and every booking failed before its
// request was sent. getRandomValues is available in every context, so it is the fallback.
type KeySource = Pick<Crypto, 'getRandomValues'> & { randomUUID?: () => string };

export function newRequestKey(source: KeySource = globalThis.crypto): string {
  if (typeof source.randomUUID === 'function') return source.randomUUID();
  const b = source.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const h = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
