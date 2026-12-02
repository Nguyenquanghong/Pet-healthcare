import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AuthService } from '../dist/src/application/services/auth.js';
import { signToken, issuedBeforePasswordChange } from '../dist/src/lib/token.js';
import { sessionRevoked } from '../../services/notification/dist/sessions.js';

// AUTH-RESET-LOGIN-RACE (review 02/12): a login that verified the old password but signs after the password changed
// must not give a usable session. The token carries the credential version it verified (`pwc`); Core
// (issuedBeforePasswordChange, used by currentAccount and the directory) and Notification (sessionRevoked, fed by
// identity.sessions-revoked.v1) revoke it. Real AuthService and signToken (HS256), fake persistence and a barrier.
process.env.JWT_SECRET = randomBytes(32).toString('hex');

function account(role) {
  return role === 'owner'
    ? { id: 'owner-1', email: 'owner@example.test', username: null, role: 'owner', passwordHash: 'old', passwordSalt: 's', passwordChangedAt: null }
    : { id: 'admin-1', email: null, username: 'admin', role: 'admin', passwordHash: 'old', passwordSalt: 's', passwordChangedAt: new Date('2099-01-01T00:00:00.123Z') };
}
function clinic(row) {
  let release, reached;
  const paused = new Promise(ok => (release = ok)), verifying = new Promise(ok => (reached = ok));
  let hold = true;
  const users = {
    // A copy, as a database read is: the change below does not reach a row already read.
    findOwnerByEmail: async () => ({ ...row }),
    findStaffByUsername: async () => ({ ...row }),
    findById: async () => ({ ...row }),
    updatePassword: async (_id, data) => Object.assign(row, data, { passwordChangedAt: new Date(row.passwordChangedAt ? row.passwordChangedAt.getTime() + 5000 : Date.now()) }),
  };
  const passwords = {
    verify: async (password, hash) => {
      if (hold) { hold = false; reached(); await paused; }
      return password === hash;
    },
    hash: async password => ({ passwordHash: password, passwordSalt: 's' }),
  };
  return { service: new AuthService({ users, passwords, tokens: { sign: signToken } }), release: () => release(), verifying };
}
const login = (service, row, password) =>
  row.role === 'owner' ? service.ownerLogin({ email: row.email, password }) : service.adminLogin({ username: row.username, password });
const notificationDb = row => ({ sessionRevocation: { findUnique: async () => (row.passwordChangedAt ? { revokedBefore: row.passwordChangedAt } : null) } });

for (const role of ['owner', 'admin']) {
  test(`${role}: a login that verified the old password and signs after the change is revoked in Core and Notification`, async () => {
    const row = account(role);
    const { service, release, verifying } = clinic(row);
    const racing = login(service, row, 'old');
    await verifying;                                   // the old hash is verified, the token not signed yet
    const owner = clinic(row); owner.release();      // the account owner's own request, never held
    await owner.service.changePassword({ sub: row.id, role }, { currentPassword: 'old', newPassword: 'New-pass-123', confirmPassword: 'New-pass-123' });
    release();
    const { token } = await racing;
    assert.equal(issuedBeforePasswordChange(token, row.passwordChangedAt), true, 'Core revokes it (currentAccount, directory)');
    assert.equal(await sessionRevoked(notificationDb(row), row.id, token), true, 'Notification revokes it');

    // The new password signs in, and that session stays usable everywhere.
    const fresh = clinic(row); fresh.release();
    const next = await login(fresh.service, row, 'New-pass-123');
    assert.equal(jwt.decode(next.token).pwc, row.passwordChangedAt.getTime());
    assert.equal(issuedBeforePasswordChange(next.token, row.passwordChangedAt), false);
    assert.equal(await sessionRevoked(notificationDb(row), row.id, next.token), false);
  });
}

test('Notification never revokes a newer login because the revocation event is not consumed yet', async () => {
  const token = signToken('owner-1', 'owner', new Date('2099-01-02T00:00:00.000Z'));
  const stale = { sessionRevocation: { findUnique: async () => ({ revokedBefore: new Date('2099-01-01T00:00:00.000Z') }) } };
  const none = { sessionRevocation: { findUnique: async () => null } };
  assert.equal(await sessionRevoked(stale, 'owner-1', token), false);
  assert.equal(await sessionRevoked(none, 'owner-1', token), false);
});

test('a token without pwc (issued before this change, or a service token) keeps the iat rule', async () => {
  const legacy = signToken('owner-1', 'owner');
  assert.equal(jwt.decode(legacy).pwc, undefined);
  const iat = jwt.decode(legacy).iat * 1000;
  assert.equal(issuedBeforePasswordChange(legacy, new Date(iat + 1000)), true, 'changed a second after it was issued');
  assert.equal(issuedBeforePasswordChange(legacy, new Date(iat - 1000)), false, 'issued after the change');
  assert.equal(await sessionRevoked({ sessionRevocation: { findUnique: async () => ({ revokedBefore: new Date(iat + 1000) }) } }, 'owner-1', legacy), true);
});

test('pwc compares in ms: a change within the same second as the login still revokes it', () => {
  const changedAt = new Date('2099-01-01T00:00:00.100Z');
  const token = signToken('owner-1', 'owner', new Date('2099-01-01T00:00:00.000Z'));
  assert.equal(issuedBeforePasswordChange(token, changedAt), true);
  assert.equal(issuedBeforePasswordChange(signToken('owner-1', 'owner', changedAt), changedAt), false);
  assert.equal(issuedBeforePasswordChange(signToken('owner-1', 'owner', null), null), false, 'never changed: nothing to revoke');
});
