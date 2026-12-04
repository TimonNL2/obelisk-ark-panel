import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { config } from './config.js';
import { db, newId } from './db.js';
import { badRequest, HttpError } from './util/errors.js';

// With HTTPS the cookie gets the __Host- prefix: browsers then only accept it over HTTPS,
// for this exact host, and never from a subdomain.
export const COOKIE = config.secureCookies ? '__Host-arkpanel_session' : 'arkpanel_session';
const SESSION_DAYS = 30;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export async function hashPassword(pw) {
  return bcrypt.hash(pw, 11);
}

export function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw badRequest('Password must be at least 8 characters');
  if (pw.length > 200) throw badRequest('Password is too long');
}

export function validateUsername(name) {
  const n = String(name || '').trim();
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(n)) throw badRequest('Username must be 3-32 characters (letters, numbers, _ . -)');
  return n;
}

export async function createUser(username, password) {
  const name = validateUsername(username);
  validatePassword(password);
  if (db.data.users.some((u) => u.username.toLowerCase() === name.toLowerCase())) throw badRequest('That username already exists');
  const user = { id: newId(), username: name, passwordHash: await hashPassword(password), createdAt: new Date().toISOString() };
  db.data.users.push(user);
  db.save();
  return user;
}

export const publicUser = (u) => ({
  id: u.id, username: u.username, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt || null,
  twoFactor: !!u.totp?.enabled, recoveryCodesLeft: u.totp?.enabled ? (u.totp.recovery || []).length : null,
});

/**
 * Parse a Cookie header. Never throws: cookies come straight from the client, and a
 * malformed value (e.g. "%E0%A4%A") must not be able to crash the panel.
 */
export function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string') return out;
  for (const part of header.slice(0, 8192).split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const raw = part.slice(eq + 1).trim();
    let value = raw;
    try { value = decodeURIComponent(raw); } catch { /* keep the raw value */ }
    out[part.slice(0, eq).trim()] = value;
  }
  return out;
}

// Sessions end after 14 days without activity, and always after 60 days.
const IDLE_DAYS = 14;
const MAX_DAYS = 60;

/** A session is valid when it exists, has not expired and its user still exists. */
export function findSession(hash) {
  const session = db.data.sessions.find((s) => s.hash === hash);
  if (!session) return null;
  const now = Date.now();
  if (new Date(session.expiresAt).getTime() < now) return null;
  if (now - new Date(session.createdAt).getTime() > MAX_DAYS * 86400_000) return null;
  const user = db.data.users.find((u) => u.id === session.userId);
  return user ? { user, session } : null;
}

export function sessionUser(cookieHeader) {
  const cookies = parseCookies(cookieHeader);
  const token = cookies[COOKIE];
  if (!token) return null;
  const found = findSession(sha(token));
  if (!found) return null;
  // sliding idle expiry, written at most once per hour
  const { session } = found;
  if (Date.now() - new Date(session.touchedAt || 0).getTime() > 3600_000) {
    session.touchedAt = new Date().toISOString();
    const maxEnd = new Date(session.createdAt).getTime() + MAX_DAYS * 86400_000;
    session.expiresAt = new Date(Math.min(Date.now() + IDLE_DAYS * 86400_000, maxEnd)).toISOString();
    db.save();
  }
  return found;
}

const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: config.secureCookies,
  path: '/',
});

export function createSession(res, user, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.data.sessions.push({
    id: crypto.randomBytes(6).toString('hex'),
    hash: sha(token),
    userId: user.id,
    createdAt: new Date(now).toISOString(),
    touchedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + IDLE_DAYS * 86400_000).toISOString(),
    ip: req.ip,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
  });
  // prune expired sessions
  db.data.sessions = db.data.sessions.filter((s) => findSession(s.hash));
  db.save();
  res.cookie(COOKIE, token, { ...cookieOptions(), maxAge: MAX_DAYS * 86400_000 });
}

/** Fired whenever sessions are removed, so open WebSocket connections can be closed at once. */
export const sessionEvents = new EventEmitter();
const sessionsChanged = () => sessionEvents.emit('changed');

export function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    const hash = sha(token);
    db.data.sessions = db.data.sessions.filter((s) => s.hash !== hash);
    db.save();
    sessionsChanged();
  }
  res.clearCookie(COOKIE, cookieOptions());
}

export function listUserSessions(userId, currentHash) {
  return db.data.sessions
    .filter((s) => s.userId === userId && findSession(s.hash))
    .map((s) => ({ id: s.id || s.hash.slice(0, 12), createdAt: s.createdAt, lastActive: s.touchedAt, ip: s.ip, userAgent: s.userAgent, current: s.hash === currentHash }))
    .sort((a, b) => (b.lastActive || '').localeCompare(a.lastActive || ''));
}

export function revokeSession(userId, id) {
  const before = db.data.sessions.length;
  db.data.sessions = db.data.sessions.filter((s) => !(s.userId === userId && (s.id || s.hash.slice(0, 12)) === id));
  db.save();
  sessionsChanged();
  return before !== db.data.sessions.length;
}

export function destroyUserSessions(userId, exceptHash) {
  db.data.sessions = db.data.sessions.filter((s) => s.userId !== userId || s.hash === exceptHash);
  db.save();
  sessionsChanged();
}

/** Express middleware: require a logged-in user and a CSRF header on state-changing requests. */
export function requireAuth(req, res, next) {
  const found = sessionUser(req.headers.cookie);
  if (!found) return next(new HttpError(401, 'Not logged in'));
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-arkpanel'] !== '1') {
    return next(new HttpError(403, 'Missing request header'));
  }
  req.user = found.user;
  req.session = found.session;
  next();
}

/* --------- login rate limiting (in memory) ---------
 * Per IP address (10 failures / 15 min) and per account (30 failures / 15 min), so
 * guessing from many addresses at once is slowed down too. */
const attempts = new Map();
const WINDOW = 15 * 60000;
const LIMITS = { ip: 10, acct: 30 };
const keyFor = (kind, v) => `${kind}:${String(v || '').trim().toLowerCase().slice(0, 64)}`;

function recent(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < WINDOW);
  if (list.length) attempts.set(key, list); else attempts.delete(key);
  return list;
}

export function checkLoginRate(ip, username) {
  if (recent(keyFor('ip', ip)).length >= LIMITS.ip) throw new HttpError(429, 'Too many login attempts. Try again in 15 minutes.');
  if (username && recent(keyFor('acct', username)).length >= LIMITS.acct) {
    throw new HttpError(429, 'This account is temporarily locked because of too many failed logins. Try again in 15 minutes.');
  }
}
export function recordFailedLogin(ip, username) {
  const now = Date.now();
  // keep memory bounded when many different addresses try to log in
  if (attempts.size > 5000) {
    for (const [key, list] of attempts) if (!list.some((t) => now - t < WINDOW)) attempts.delete(key);
    if (attempts.size > 5000) attempts.clear();
  }
  for (const key of [keyFor('ip', ip), username ? keyFor('acct', username) : null].filter(Boolean)) {
    const list = attempts.get(key) || [];
    list.push(now);
    attempts.set(key, list);
  }
}
export function clearLoginAttempts(ip, username) {
  attempts.delete(keyFor('ip', ip));
  if (username) attempts.delete(keyFor('acct', username));
}

// A real hash, so a login with an unknown username takes as long as one with a wrong password
// (otherwise the response time reveals which usernames exist).
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 11);

export async function verifyLogin(username, password) {
  const user = db.data.users.find((u) => u.username.toLowerCase() === String(username || '').trim().toLowerCase());
  const ok = await bcrypt.compare(String(password || '').slice(0, 200), user?.passwordHash || DUMMY_HASH);
  return ok && user ? user : null;
}
