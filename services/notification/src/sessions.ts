import type { PrismaClient } from './generated/client/index.js';

// AQ-05: same rule as Core (backend/src/lib/token.ts issuedBeforePasswordChange):
// a token whose credential version `pwc` (ms) is before the user's last password change
// is revoked; one without `pwc` is revoked when its iat (whole seconds) is before it.
// The comparison is one-sided, so an event not consumed yet never revokes a newer login. The instant comes from Core's identity.sessions-revoked.v1 event, so
// Notification never calls Core on a read. Call only after the signature was verified.
export async function sessionRevoked(db: PrismaClient, userId: string, token: string): Promise<boolean> {
  const row = await db.sessionRevocation.findUnique({ where: { userId }, select: { revokedBefore: true } });
  if (!row) return false;
  let claims: { iat?: unknown; pwc?: unknown } | undefined;
  try {
    claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
  } catch {
    return true;
  }
  if (typeof claims?.pwc === 'number') return claims.pwc < row.revokedBefore.getTime();
  return typeof claims?.iat !== 'number' || claims.iat < Math.floor(row.revokedBefore.getTime() / 1000);
}
