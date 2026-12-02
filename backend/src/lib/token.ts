import jwt from 'jsonwebtoken';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { BRANCH_SCOPE_USE } from '@nipopeto/contracts';
import { roles, type Role } from '../domain/auth.js';

// M2.2: branchIds never comes from the token; currentAccount adds it from the account row.
export type AuthPayload = { sub: string; role: Role; branchIds?: string[] };
let cached: ReturnType<typeof readAsymmetric> | undefined;
let cachedSource: string | undefined;

export function asymmetricConfig() {
  const source = JSON.stringify(
    ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY', 'JWT_ISSUER', 'JWT_AUDIENCE', 'JWT_KEY_ID'].map(k => process.env[k] ?? ''),
  );
  if (source !== cachedSource) {
    cached = readAsymmetric();
    cachedSource = source;
  }
  return cached ?? null;
}
function readAsymmetric() {
  const names = ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY', 'JWT_ISSUER', 'JWT_AUDIENCE'];
  if (!names.some(k => process.env[k])) return null;
  if (!['JWT_PUBLIC_KEY', 'JWT_ISSUER', 'JWT_AUDIENCE'].every(k => process.env[k]))
    throw new Error('INCOMPLETE_JWT_CONFIGURATION');
  const publicKey = createPublicKey(process.env.JWT_PUBLIC_KEY!);
  if (publicKey.asymmetricKeyType !== 'rsa' || (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048)
    throw new Error('INVALID_JWT_PUBLIC_KEY');
  const privateKey = process.env.JWT_PRIVATE_KEY ? createPrivateKey(process.env.JWT_PRIVATE_KEY) : undefined;
  if (
    privateKey &&
    !createPublicKey(privateKey)
      .export({ type: 'spki', format: 'der' })
      .equals(publicKey.export({ type: 'spki', format: 'der' }))
  )
    throw new Error('JWT_KEY_PAIR_MISMATCH');
  const keyId = process.env.JWT_KEY_ID;
  if (keyId !== undefined && !/^[a-zA-Z0-9_.-]{1,64}$/.test(keyId)) throw new Error('INVALID_JWT_KEY_ID');
  return { publicKey, privateKey, issuer: process.env.JWT_ISSUER!, audience: process.env.JWT_AUDIENCE!, keyId };
}

function secret() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters.');
  return value;
}

// AUTH-RESET-LOGIN-RACE (review 02/12): a login signs the credential version it verified (`pwc`, the account's
// passwordChangedAt in ms, 0 if never changed), read together with the hash. A login that verified the old password
// but signs after a change carries the old version and is revoked, whatever its iat. Without `credentialChangedAt`
// (a service token for an actor) the token has no `pwc` and the iat rule below applies.
export function signToken(userId: string, role: Role, credentialChangedAt?: Date | null) {
  const config = asymmetricConfig();
  if (config && !config.privateKey) throw new Error('JWT_SIGNING_KEY_REQUIRED');
  const claims = credentialChangedAt === undefined ? { role } : { role, pwc: credentialChangedAt?.getTime() ?? 0 };
  return jwt.sign(claims, config?.privateKey ?? secret(), {
    algorithm: config ? 'RS256' : 'HS256',
    ...(config
      ? { issuer: config.issuer, audience: config.audience, ...(config.keyId ? { keyid: config.keyId } : {}) }
      : {}),
    subject: userId,
    expiresIn: (process.env.JWT_EXPIRES_IN || '8h') as jwt.SignOptions['expiresIn'],
  });
}

// NOTIF-BRANCH-SCOPE (review 02/12): proof for Notification of the branches a staff member or doctor is limited to (null =
// the whole chain), signed per request by the proxy from the account row Core just read. Lives 30 s and carries no `role`,
// so neither service accepts it as a sign-in token; Notification checks the signature, `use` and that `sub` is the caller.
export function signBranchScope(userId: string, branchIds: string[] | null) {
  const config = asymmetricConfig();
  if (!config?.privateKey) throw new Error('JWT_SIGNING_KEY_REQUIRED');
  return jwt.sign({ use: BRANCH_SCOPE_USE, branchIds }, config.privateKey, {
    algorithm: 'RS256',
    issuer: config.issuer,
    audience: config.audience,
    ...(config.keyId ? { keyid: config.keyId } : {}),
    subject: userId,
    expiresIn: 30,
  });
}

// AQ-05: a token issued before the account's last password change is revoked.
// Call only after the signature was verified. A token with `pwc` is revoked when the password changed after the
// version it was signed for (ms, exact). One without (issued before 02/12, or a service token) keeps the iat rule:
// iat is in seconds, so a token issued in the same second as the change is still accepted.
export function issuedBeforePasswordChange(token: string, passwordChangedAt: Date | null | undefined): boolean {
  if (!passwordChangedAt) return false;
  const claims = jwt.decode(token) as { iat?: unknown; pwc?: unknown } | null;
  if (typeof claims?.pwc === 'number') return claims.pwc < passwordChangedAt.getTime();
  return typeof claims?.iat !== 'number' || claims.iat < Math.floor(passwordChangedAt.getTime() / 1000);
}

export function verifyToken(token: string): AuthPayload {
  const config = asymmetricConfig();
  if (token.length > 8192) throw new Error('Invalid token payload.');
  if (config?.keyId && jwt.decode(token, { complete: true })?.header.kid !== config.keyId)
    throw new Error('Invalid token key.');
  const payload = config
    ? jwt.verify(token, config.publicKey, { algorithms: ['RS256'], issuer: config.issuer, audience: config.audience })
    : jwt.verify(token, secret(), { algorithms: ['HS256'] });
  if (
    typeof payload === 'string' ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    payload.sub.length > 200 ||
    !roles.includes(payload.role) ||
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp)
  )
    throw new Error('Invalid token payload.');
  return { sub: payload.sub, role: payload.role as Role };
}
