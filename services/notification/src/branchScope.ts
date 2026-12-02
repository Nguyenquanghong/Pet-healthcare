import { createPublicKey } from 'node:crypto';
import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { BRANCH_ID_PATTERN, BRANCH_SCOPE_HEADER, BRANCH_SCOPE_USE, branchAssignable } from '@nipopeto/contracts';
import type { Actor } from './notifications.js';

// NOTIF-BRANCH-SCOPE (review 02/12): checks the proof of a staff member's branch scope that Core sends with a proxied
// request (why Core proves it, rather than Notification asking or copying accounts: backend/src/composition/notificationScope.ts).
// Returns the branches the caller is limited to, or null for the whole chain, and throws for anything it cannot trust:
// a bad signature, another key, an expired token, a token for another user, a sign-in token, malformed branches.
export type BranchScopeVerifier = (proof: string, sub: string) => string[] | null;

export function branchScopeVerifier(config: {
  publicKey: string;
  issuer: string;
  audience: string;
}): BranchScopeVerifier {
  const key = createPublicKey(config.publicKey);
  if (
    key.asymmetricKeyType !== 'rsa' ||
    (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
    !config.issuer ||
    !config.audience
  )
    throw new Error('INVALID_AUTH_CONFIGURATION');
  const keyId = process.env.JWT_KEY_ID;
  return (proof, sub) => {
    if (proof.length > 4096) throw new Error('INVALID_BRANCH_SCOPE');
    const decoded = jwt.verify(proof, key, {
      algorithms: ['RS256'],
      issuer: config.issuer,
      audience: config.audience,
      clockTolerance: 5,
      complete: true,
    });
    const claims = decoded.payload;
    if (
      (keyId && decoded.header.kid !== keyId) ||
      typeof claims === 'string' ||
      claims.use !== BRANCH_SCOPE_USE ||
      claims.sub !== sub ||
      'role' in claims ||
      typeof claims.exp !== 'number'
    )
      throw new Error('INVALID_BRANCH_SCOPE');
    const { branchIds } = claims;
    if (branchIds === null) return null;
    // An empty list is never sent; reading it as "no limit" here would widen the inbox, so it is refused.
    if (
      !Array.isArray(branchIds) ||
      !branchIds.length ||
      branchIds.length > 100 ||
      !branchIds.every(id => typeof id === 'string' && BRANCH_ID_PATTERN.test(id))
    )
      throw new Error('INVALID_BRANCH_SCOPE');
    return branchIds;
  };
}

// NOTIF-BRANCH-SCOPE (review 02/12): enforcement. A staff member or doctor may be limited to some branches, and only Core
// knows the account row (currentAccount reads it per request, so an assignment change needs no new sign-in). Core's proxy
// signs the scope into X-Branch-Scope for every such actor, whole chain included (no new credential, no extra Core call
// per inbox request as in ADR-P15, no replicated table that lags a change). A request without a valid proof for this very
// token owner gets 403 and no inbox row, never the whole chain. Admins and owners are never limited and need none.
// Mounted on every route but POST /send, so a route added later is limited by default; /send reads no inbox row (its recipient
// is an owner, chain-wide, and Core's authorize-send is its check). Only this middleware may give an actor `branchIds`.
export const limitedToBranches =
  (verify?: BranchScopeVerifier): RequestHandler =>
  (req, res, next) => {
    const actor: Actor = res.locals.actor;
    if ((req.method === 'POST' && req.path === '/send') || !branchAssignable(actor.role)) {
      next();
      return;
    }
    try {
      const proof = req.headers[BRANCH_SCOPE_HEADER];
      if (!verify || typeof proof !== 'string') throw new Error('BRANCH_SCOPE_REQUIRED');
      const branchIds = verify(proof, actor.sub);
      res.locals.actor = Object.freeze({ ...actor, ...(branchIds ? { branchIds } : {}) });
      next();
    } catch {
      res.status(403).json({ error: 'Branch scope could not be verified.', code: 'BRANCH_SCOPE_REQUIRED' });
    }
  };
