import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db } from '../db.js';
import { ah, badRequest, notFound, HttpError } from '../util/errors.js';
import {
  requireAuth, verifyLogin, createSession, destroySession, publicUser, checkLoginRate, recordFailedLogin,
  clearLoginAttempts, createUser, validatePassword, hashPassword, destroyUserSessions, listUserSessions, revokeSession,
  sessionUser,
} from '../auth.js';
import { generateSecret, verifyCode, otpauthUrl, generateRecoveryCodes, hashRecoveryCode } from '../totp.js';
import { audit, auditReq } from '../audit.js';

export const authRouter = Router();

/** Check a 2FA code or a single-use recovery code; consumes what it uses. */
function checkSecondFactor(user, code) {
  const c = String(code || '').trim();
  if (!c) return false;
  if (/^\d{6}$/.test(c.replace(/\s/g, ''))) {
    const step = verifyCode(user.totp.secret, c, { lastStep: user.totp.lastStep ?? -1 });
    if (step === null) return false;
    user.totp.lastStep = step; // the same code can't be used twice
    return true;
  }
  const hash = hashRecoveryCode(c);
  const idx = (user.totp.recovery || []).indexOf(hash);
  if (idx === -1) return false;
  user.totp.recovery.splice(idx, 1);
  return 'recovery';
}

authRouter.post('/auth/login', ah(async (req, res) => {
  const username = String(req.body?.username || '').slice(0, 64);
  checkLoginRate(req.ip, username);
  const user = await verifyLogin(username, req.body?.password);
  if (!user) {
    recordFailedLogin(req.ip, username);
    audit({ user: username || null, ip: req.ip, action: 'login', ok: false, details: { reason: 'wrong username or password' } });
    throw badRequest('Wrong username or password');
  }
  if (user.totp?.enabled) {
    if (!req.body?.code) {
      // password was right, now ask for the second factor
      return res.status(401).json({ error: 'Enter the code from your authenticator app', needsCode: true });
    }
    const second = checkSecondFactor(user, req.body.code);
    if (!second) {
      recordFailedLogin(req.ip, username);
      audit({ user: user.username, ip: req.ip, action: 'login', ok: false, details: { reason: 'wrong 2FA code' } });
      db.save();
      throw new HttpError(401, 'Wrong or already used code');
    }
    if (second === 'recovery') audit({ user: user.username, ip: req.ip, action: 'login with recovery code', details: { codesLeft: user.totp.recovery.length } });
  }
  clearLoginAttempts(req.ip, username);
  user.lastLoginAt = new Date().toISOString();
  createSession(res, user, req);
  audit({ user: user.username, ip: req.ip, action: 'login' });
  res.json({ user: publicUser(user) });
}));

authRouter.post('/auth/logout', (req, res) => {
  const found = sessionUser(req.headers.cookie);
  destroySession(req, res);
  if (found) audit({ user: found.user.username, ip: req.ip, action: 'logout' });
  res.json({ ok: true });
});

authRouter.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user), panelName: db.data.settings.panelName });
});

authRouter.post('/auth/password', requireAuth, ah(async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!(await bcrypt.compare(String(currentPassword || ''), req.user.passwordHash))) throw badRequest('Current password is wrong');
  validatePassword(newPassword);
  req.user.passwordHash = await hashPassword(newPassword);
  destroyUserSessions(req.user.id, req.session.hash);
  db.save();
  auditReq(req, 'changed own password (other sessions signed out)');
  res.json({ ok: true });
}));

/* ------------------------------ sessions ------------------------------ */

authRouter.get('/auth/sessions', requireAuth, (req, res) => {
  res.json(listUserSessions(req.user.id, req.session.hash));
});

authRouter.delete('/auth/sessions/:id', requireAuth, (req, res) => {
  if (!revokeSession(req.user.id, req.params.id)) throw notFound('Session not found');
  auditReq(req, 'signed out a session', { target: req.params.id });
  res.json({ ok: true });
});

authRouter.post('/auth/sessions/revoke-others', requireAuth, (req, res) => {
  destroyUserSessions(req.user.id, req.session.hash);
  auditReq(req, 'signed out all other sessions');
  res.json({ ok: true });
});

/* ------------------------------ two-factor login ------------------------------ */

const requirePassword = async (req) => {
  if (!(await bcrypt.compare(String(req.body?.password || ''), req.user.passwordHash))) throw badRequest('Password is wrong');
};

authRouter.post('/auth/2fa/setup', requireAuth, ah(async (req, res) => {
  await requirePassword(req);
  if (req.user.totp?.enabled) throw badRequest('Two-factor login is already on');
  const secret = generateSecret();
  req.user.totpPending = { secret, createdAt: new Date().toISOString() };
  db.save();
  res.json({ secret, url: otpauthUrl(secret, req.user.username, db.data.settings.panelName || 'Obelisk') });
}));

authRouter.post('/auth/2fa/enable', requireAuth, ah(async (req, res) => {
  const pending = req.user.totpPending;
  if (!pending) throw badRequest('Start the setup first');
  const step = verifyCode(pending.secret, req.body?.code);
  if (step === null) throw badRequest('That code is not correct. Check the time on your phone and try again.');
  const recovery = generateRecoveryCodes();
  req.user.totp = { enabled: true, secret: pending.secret, lastStep: step, recovery: recovery.map(hashRecoveryCode), enabledAt: new Date().toISOString() };
  delete req.user.totpPending;
  destroyUserSessions(req.user.id, req.session.hash); // other sessions must log in again with 2FA
  db.save();
  auditReq(req, 'turned on two-factor login');
  res.json({ ok: true, recoveryCodes: recovery });
}));

authRouter.post('/auth/2fa/disable', requireAuth, ah(async (req, res) => {
  await requirePassword(req);
  if (!req.user.totp?.enabled) throw badRequest('Two-factor login is not on');
  if (!checkSecondFactor(req.user, req.body?.code)) throw badRequest('Wrong code');
  delete req.user.totp;
  db.save();
  auditReq(req, 'turned off two-factor login');
  res.json({ ok: true });
}));

authRouter.post('/auth/2fa/recovery-codes', requireAuth, ah(async (req, res) => {
  await requirePassword(req);
  if (!req.user.totp?.enabled) throw badRequest('Two-factor login is not on');
  const recovery = generateRecoveryCodes();
  req.user.totp.recovery = recovery.map(hashRecoveryCode);
  db.save();
  auditReq(req, 'made new recovery codes');
  res.json({ recoveryCodes: recovery });
}));

/* ------------------------------ users ------------------------------ */

export const usersRouter = Router();

usersRouter.get('/users', (req, res) => {
  res.json(db.data.users.map(publicUser));
});

usersRouter.post('/users', ah(async (req, res) => {
  const user = await createUser(req.body?.username, req.body?.password);
  res.status(201).json(publicUser(user));
}));

usersRouter.put('/users/:id/password', ah(async (req, res) => {
  const user = db.data.users.find((u) => u.id === req.params.id);
  if (!user) throw notFound('User not found');
  validatePassword(req.body?.password);
  user.passwordHash = await hashPassword(req.body.password);
  destroyUserSessions(user.id, user.id === req.user.id ? req.session.hash : undefined);
  db.save();
  res.json({ ok: true });
}));

usersRouter.post('/users/:id/reset-2fa', (req, res) => {
  const user = db.data.users.find((u) => u.id === req.params.id);
  if (!user) throw notFound('User not found');
  if (user.id === req.user.id) throw badRequest('Turn off your own two-factor login under My account');
  delete user.totp;
  delete user.totpPending;
  destroyUserSessions(user.id);
  db.save();
  res.json({ ok: true });
});

usersRouter.delete('/users/:id', (req, res) => {
  if (req.params.id === req.user.id) throw badRequest('You cannot delete your own account');
  if (db.data.users.length <= 1) throw badRequest('At least one user must remain');
  db.data.users = db.data.users.filter((u) => u.id !== req.params.id);
  destroyUserSessions(req.params.id);
  db.save();
  res.json({ ok: true });
});
