import fs from 'node:fs';
import path from 'node:path';
import { paths } from './config.js';

/**
 * Activity log: who did what, from where. One JSON object per line in logs/audit.log,
 * rotated at 5 MB (one old file kept). Secrets are never written.
 */
const FILE = path.join(paths.logs, 'audit.log');
const MAX_BYTES = 5 * 1024 * 1024;
const SECRET_KEY = /pass|secret|token|code|cookie|content|key$/i;

/** Copy of a request body that is safe to log: secrets redacted, long values shortened. */
export function redact(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 120 ? `${value.slice(0, 117)}...` : value;
  if (typeof value !== 'object') return value;
  if (depth > 3) return '…';
  if (Array.isArray(value)) return value.length > 10 ? `[${value.length} items]` : value.map((v) => redact(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value).slice(0, 30)) {
    out[k] = SECRET_KEY.test(k) && v !== '' && v !== undefined ? (k.toLowerCase() === 'content' ? `[${String(v).length} chars]` : '[hidden]') : redact(v, depth + 1);
  }
  return out;
}

export function audit({ user = null, ip = null, action, target = null, details = null, ok = true }) {
  const entry = { t: new Date().toISOString(), user, ip, action, target, ok, details: details ? redact(details) : undefined };
  try {
    try { if (fs.statSync(FILE).size > MAX_BYTES) fs.renameSync(FILE, `${FILE}.1`); } catch { /* no file yet */ }
    fs.appendFileSync(FILE, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  } catch (err) {
    console.error('[audit] could not write:', err.message);
  }
}

export const auditReq = (req, action, extra = {}) => audit({ user: req.user?.username || extra.user || null, ip: req.ip, action, ...extra });

/** Newest entries first. */
export function readAudit({ limit = 300, query = '' } = {}) {
  const lines = [];
  for (const f of [FILE, `${FILE}.1`]) {
    try { lines.push(...fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).reverse()); } catch { /* none */ }
    if (lines.length >= 5000) break;
  }
  const q = String(query || '').toLowerCase();
  const out = [];
  for (const line of lines) {
    if (q && !line.toLowerCase().includes(q)) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip broken line */ }
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Express middleware: log every change made through the API (anything but GET),
 * after the response is sent so the result (success/failure) is known.
 */
export function auditChanges(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  res.on('finish', () => {
    audit({
      user: req.user?.username || null,
      ip: req.ip,
      action: `${req.method} ${req.baseUrl}${req.path}`.replace(/\/+$/, ''),
      ok: res.statusCode < 400,
      details: req.body && Object.keys(req.body).length ? req.body : (Object.keys(req.query || {}).length ? req.query : null),
    });
  });
  next();
}
