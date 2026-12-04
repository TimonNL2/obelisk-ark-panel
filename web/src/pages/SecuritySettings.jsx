import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { AnimatePresence, motion } from 'motion/react';
import {
  KeyRound, ShieldCheck, ShieldOff, MonitorSmartphone, LogOut, ScrollText, Search, ArrowUpCircle, Download, Info,
  CheckCircle2, RefreshCw, XCircle,
} from 'lucide-react';
import { del, get, post } from '../lib/api.js';
import { usePoll } from '../lib/hooks.js';
import { dateTime, timeAgo } from '../lib/format.js';
import { useApp } from '../App.jsx';
import {
  Alert, Badge, Button, Card, CardHeader, CopyButton, EmptyState, Field, Input, Loading, Modal, cx, useAction, useConfirm, useToast,
} from '../components/ui.jsx';

/* ------------------------------ password ------------------------------ */

function PasswordCard() {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, run] = useAction();
  const toast = useToast();
  const submit = (e) => {
    e.preventDefault();
    if (form.newPassword !== form.confirm) { toast.error('The new passwords do not match'); return; }
    run('pw', async () => { await post('/auth/password', form); setForm({ currentPassword: '', newPassword: '', confirm: '' }); }, 'Password changed. Other sessions were signed out.');
  };
  return (
    <Card>
      <CardHeader icon={KeyRound} title="Password" />
      <form className="space-y-4 p-5" onSubmit={submit}>
        <Field label="Current password"><Input type="password" required autoComplete="current-password" value={form.currentPassword} onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="New password" hint="At least 8 characters, longer is better."><Input type="password" required minLength={8} autoComplete="new-password" value={form.newPassword} onChange={(e) => setForm({ ...form, newPassword: e.target.value })} /></Field>
          <Field label="Repeat new password"><Input type="password" required autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} /></Field>
        </div>
        <Button type="submit" variant="primary" loading={busy === 'pw'}>Change password</Button>
      </form>
    </Card>
  );
}

/* ------------------------------ two-factor ------------------------------ */

function RecoveryCodes({ codes, onDone }) {
  const text = codes.join('\n');
  return (
    <div className="space-y-4">
      <Alert type="warning" title="Save these recovery codes now">
        Each code works once, for when you don't have your phone. They are not shown again. Store them in a password manager or print them.
      </Alert>
      <div className="grid grid-cols-2 gap-2 rounded-xl border border-ink-700 bg-ink-950 p-4 font-mono text-sm">
        {codes.map((c) => <span key={c} className="text-ink-100">{c}</span>)}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <CopyButton value={text} className="h-9 px-3 text-sm" />
        <Button onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`Obelisk recovery codes\n\n${text}\n`], { type: 'text/plain' })); a.download = 'obelisk-recovery-codes.txt'; a.click(); }} icon={Download}>Download</Button>
        <Button variant="primary" onClick={onDone}>I saved them</Button>
      </div>
    </div>
  );
}

function TwoFactorCard() {
  const { user, reloadSession } = useApp();
  const [step, setStep] = useState(null); // null | 'password' | 'scan' | 'codes' | 'disable' | 'newcodes'
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState(null);
  const [qr, setQr] = useState(null);
  const [codes, setCodes] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const close = () => { setStep(null); setPassword(''); setCode(''); setSetup(null); setQr(null); setError(null); };
  const call = async (fn) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  useEffect(() => {
    if (setup?.url) QRCode.toDataURL(setup.url, { margin: 1, width: 220, color: { dark: '#0c0d0f', light: '#eceef1' } }).then(setQr).catch(() => setQr(null));
  }, [setup]);

  const on = user.twoFactor;
  return (
    <Card>
      <CardHeader icon={ShieldCheck} title="Two-factor login"
        subtitle="Asks for a code from an app on your phone (Google/Microsoft Authenticator, Aegis, Bitwarden, ...) after your password"
        actions={on ? <Badge color="green">On</Badge> : <Badge color="yellow">Off</Badge>} />
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <p className="text-sm text-ink-300">
          {on
            ? `A stolen password alone is no longer enough to log in. ${user.recoveryCodesLeft} recovery code(s) left.`
            : 'Strongly recommended, especially when the panel is reachable from outside your home network.'}
        </p>
        <div className="flex gap-2">
          {on ? (
            <>
              <Button variant="ghost" onClick={() => setStep('newcodes')}>New recovery codes</Button>
              <Button variant="danger-ghost" icon={ShieldOff} onClick={() => setStep('disable')}>Turn off</Button>
            </>
          ) : <Button variant="primary" icon={ShieldCheck} onClick={() => setStep('password')}>Turn on</Button>}
        </div>
      </div>

      <Modal open={!!step} onClose={step === 'codes' ? () => {} : close} size="md"
        title={{ password: 'Turn on two-factor login', scan: 'Scan the QR code', codes: 'Recovery codes', disable: 'Turn off two-factor login', newcodes: 'New recovery codes' }[step] || ''}>
        {error && <Alert type="error" className="mb-4">{error}</Alert>}
        {step === 'password' && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); call(async () => { setSetup(await post('/auth/2fa/setup', { password })); setStep('scan'); }); }}>
            <Field label="Confirm with your password"><Input type="password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={close}>Cancel</Button><Button type="submit" variant="primary" loading={busy}>Continue</Button></div>
          </form>
        )}
        {step === 'scan' && setup && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); call(async () => { const r = await post('/auth/2fa/enable', { code }); setCodes(r.recoveryCodes); setStep('codes'); }); }}>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-200">
              <li>Open your authenticator app and add an account.</li>
              <li>Scan this code, or type in the key below.</li>
              <li>Enter the 6-digit code the app shows.</li>
            </ol>
            <div className="flex flex-col items-center gap-3">
              {qr ? <img src={qr} alt="QR code for your authenticator app" className="size-[220px] rounded-xl" /> : <div className="skeleton size-[220px] rounded-xl" />}
              <div className="flex items-center gap-1 rounded-lg bg-ink-900 px-3 py-1.5 font-mono text-xs text-ink-200">
                {setup.secret.match(/.{1,4}/g).join(' ')}<CopyButton value={setup.secret} />
              </div>
            </div>
            <Field label="Code from the app">
              <Input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="text-center font-display text-xl tracking-[0.3em]" placeholder="123456" />
            </Field>
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={close}>Cancel</Button><Button type="submit" variant="primary" loading={busy} disabled={code.length !== 6}>Turn on</Button></div>
          </form>
        )}
        {step === 'codes' && codes && <RecoveryCodes codes={codes} onDone={() => { close(); setCodes(null); reloadSession(); }} />}
        {step === 'disable' && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); call(async () => { await post('/auth/2fa/disable', { password, code }); close(); reloadSession(); }); }}>
            <Alert type="warning">Without two-factor login only your password protects the panel.</Alert>
            <Field label="Password"><Input type="password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>
            <Field label="Code from your app (or a recovery code)"><Input required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" /></Field>
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={close}>Cancel</Button><Button type="submit" variant="danger" loading={busy}>Turn off</Button></div>
          </form>
        )}
        {step === 'newcodes' && (codes ? <RecoveryCodes codes={codes} onDone={() => { close(); setCodes(null); reloadSession(); }} /> : (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); call(async () => { const r = await post('/auth/2fa/recovery-codes', { password }); setCodes(r.recoveryCodes); }); }}>
            <p className="text-sm text-ink-300">Your old recovery codes stop working.</p>
            <Field label="Password"><Input type="password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={close}>Cancel</Button><Button type="submit" variant="primary" loading={busy}>Make new codes</Button></div>
          </form>
        ))}
      </Modal>
    </Card>
  );
}

/* ------------------------------ sessions ------------------------------ */

function deviceName(ua = '') {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl/i.test(ua) ? 'curl' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

function SessionsCard() {
  const { data, reload } = usePoll(() => get('/auth/sessions'), 15000);
  const [busy, run] = useAction();
  const confirm = useConfirm();
  if (!data) return <Card><Loading rows={2} /></Card>;
  const others = data.filter((s) => !s.current).length;
  return (
    <Card>
      <CardHeader icon={MonitorSmartphone} title="Where you're logged in" subtitle="Sessions end after 14 days without use, and always after 60 days"
        actions={others > 0 && <Button size="sm" variant="danger-ghost" icon={LogOut} loading={busy === 'all'} onClick={async () => {
          if (await confirm({ title: 'Sign out everywhere else?', message: `${others} other session(s) are signed out. This one stays.`, confirmLabel: 'Sign out others' })) run('all', async () => { await post('/auth/sessions/revoke-others'); await reload(); }, 'Other sessions signed out');
        }}>Sign out everywhere else</Button>} />
      <div className="divide-y divide-ink-700/70">
        {data.map((s) => (
          <div key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
            <MonitorSmartphone className="size-4 text-ink-400" />
            <div className="min-w-0 flex-1">
              <div className="text-sm text-ink-100">{deviceName(s.userAgent)} {s.current && <Badge color="green" className="ml-1">This device</Badge>}</div>
              <div className="text-xs text-ink-400">{s.ip || 'unknown address'}, signed in {dateTime(s.createdAt)}, active {timeAgo(s.lastActive)}</div>
            </div>
            {!s.current && <Button size="sm" variant="ghost" loading={busy === s.id} onClick={() => run(s.id, async () => { await del(`/auth/sessions/${s.id}`); await reload(); }, 'Session signed out')}>Sign out</Button>}
          </div>
        ))}
      </div>
    </Card>
  );
}

export function Account() {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <div className="space-y-5"><TwoFactorCard /><PasswordCard /></div>
      <SessionsCard />
    </div>
  );
}

/* ------------------------------ activity log ------------------------------ */

const ACTION_NAMES = [
  [/^login$/, 'Logged in'], [/^logout$/, 'Logged out'], [/^console command$/, 'Console command'],
  [/^POST \/api\/servers\/[^/]+\/start$/, 'Started server'], [/^POST \/api\/servers\/[^/]+\/stop$/, 'Stopped server'],
  [/^POST \/api\/servers\/[^/]+\/restart$/, 'Restarted server'], [/^POST \/api\/servers\/[^/]+\/kill$/, 'Force killed server'],
  [/^POST \/api\/servers\/[^/]+\/update$/, 'Updated game'], [/^POST \/api\/servers\/[^/]+\/install$/, 'Installed game files'],
  [/^PUT \/api\/servers\/[^/]+$/, 'Changed server settings'], [/^POST \/api\/servers$/, 'Created server'], [/^DELETE \/api\/servers\/[^/]+$/, 'Deleted server'],
  [/^PUT \/api\/servers\/[^/]+\/game-settings$/, 'Changed game settings'], [/^PUT \/api\/servers\/[^/]+\/config\//, 'Edited config file'],
  [/^POST \/api\/servers\/[^/]+\/command$/, 'Console command'], [/^POST \/api\/servers\/[^/]+\/backups$/, 'Made backup'],
  [/restore$/, 'Restored backup'], [/^PUT \/api\/files\/.*\/write$/, 'Edited file'], [/^POST \/api\/files\/.*\/upload$/, 'Uploaded files'],
  [/^POST \/api\/files\/.*\/delete$/, 'Deleted files'], [/^POST \/api\/users$/, 'Added user'], [/^DELETE \/api\/users\//, 'Deleted user'],
  [/^PUT \/api\/users\/[^/]+\/password$/, 'Reset a password'], [/^PUT \/api\/settings/, 'Changed panel settings'],
  [/^POST \/api\/system\/update-panel$/, 'Requested panel update'], [/^POST \/api\/schedules/, 'Changed schedules'],
];
const actionName = (a) => ACTION_NAMES.find(([re]) => re.test(a))?.[1] || a;

export function ActivityLog() {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => { const t = setTimeout(() => setDebounced(query), 300); return () => clearTimeout(t); }, [query]);
  const { data } = usePoll(() => get(`/audit?limit=300&q=${encodeURIComponent(debounced)}`), 10000, [debounced]);
  const failedLogins = (data || []).filter((e) => e.action === 'login' && !e.ok && Date.now() - new Date(e.t).getTime() < 86400_000).length;

  return (
    <div className="space-y-4">
      {failedLogins >= 5 && (
        <Alert type="warning" title={`${failedLogins} failed logins in the last 24 hours`}>
          Someone may be guessing passwords. Turn on two-factor login and keep the panel off the open internet (VPN / firewall).
        </Alert>
      )}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-400" />
        <Input className="pl-9" placeholder="Search by user, IP address, server or action" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <Card className="overflow-hidden">
        <CardHeader icon={ScrollText} title="Activity" subtitle="Logins and every change made in the panel, newest first. Passwords and file contents are never logged." />
        {!data ? <Loading rows={4} /> : data.length === 0 ? <EmptyState icon={ScrollText} title="Nothing logged yet" /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-ink-700 text-left text-xs text-ink-400">
                <tr><th className="px-4 py-2.5 font-medium">When</th><th className="px-4 py-2.5 font-medium">Who</th><th className="px-4 py-2.5 font-medium">What</th><th className="hidden px-4 py-2.5 font-medium lg:table-cell">Details</th></tr>
              </thead>
              <tbody className="divide-y divide-ink-700/60">
                {data.map((e, i) => (
                  <tr key={`${e.t}-${i}`} className={cx(!e.ok && 'bg-red-500/[0.04]')}>
                    <td className="whitespace-nowrap px-4 py-2 text-ink-300" title={e.t}>{timeAgo(e.t)}</td>
                    <td className="px-4 py-2"><div className="text-ink-100">{e.user || '—'}</div><div className="text-xs text-ink-400">{e.ip}</div></td>
                    <td className="px-4 py-2">
                      <span className="inline-flex items-center gap-1.5">
                        {e.ok ? <CheckCircle2 className="size-3.5 text-beam-online" /> : <XCircle className="size-3.5 text-red-300" />}
                        {actionName(e.action)}{e.target ? <span className="text-ink-400"> · {e.target}</span> : null}
                      </span>
                    </td>
                    <td className="hidden max-w-md truncate px-4 py-2 font-mono text-xs text-ink-400 lg:table-cell" title={e.details ? JSON.stringify(e.details) : ''}>{e.details ? JSON.stringify(e.details) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/* ------------------------------ about & update ------------------------------ */

export function About() {
  const { data: info } = usePoll(() => get('/system/info'), 10000);
  const { data: update, reload } = usePoll(() => get('/system/update-panel'), 2000);
  const [busy, run] = useAction();
  const confirm = useConfirm();
  const [show, setShow] = useState(false);
  if (!info) return <Loading />;
  const rows = [
    ['Version', `${info.version}${info.commit ? ` (${info.commit})` : ''}`],
    ['Node.js', info.node],
    ['Data folder', info.dataDir],
    ['Panel port', info.panelPort],
    ['Public IP', info.publicIp || 'unknown'],
    ['Local IPs', info.localIps.join(', ') || '—'],
  ];
  return (
    <div className="space-y-5">
      <Card>
        <CardHeader icon={Info} title="About this panel" />
        <div className="divide-y divide-ink-700/60 px-5">
          {rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2.5 text-sm"><span className="text-ink-300">{k}</span><span className="truncate font-mono text-ink-100">{v}</span></div>)}
        </div>
      </Card>
      <Card>
        <CardHeader icon={ArrowUpCircle} title="Update the panel" subtitle="Downloads the latest version from GitHub, rebuilds and restarts the panel. Game servers keep running." />
        <div className="flex flex-wrap items-center justify-between gap-3 p-5">
          <p className="text-sm text-ink-300">
            {update?.running ? 'Updating... the panel restarts at the end, then reload this page.'
              : update?.ok ? 'The last update finished.' : update?.error ? 'The last update failed.' : <>Or from the shell: <code className="rounded bg-ink-800 px-1 font-mono text-ink-100">sudo arkpanel update</code></>}
          </p>
          <div className="flex gap-2">
            {update?.log?.length > 0 && <Button variant="ghost" onClick={() => setShow(true)}>Show log</Button>}
            <Button variant="primary" icon={update?.running ? RefreshCw : Download} loading={busy === 'up' || update?.running} onClick={async () => {
              if (!(await confirm({ title: 'Update the panel now?', message: 'The panel restarts at the end and you may need to reload the page.', confirmLabel: 'Update' }))) return;
              run('up', async () => { await post('/system/update-panel'); setShow(true); setTimeout(reload, 3000); });
            }}>Update panel</Button>
          </div>
        </div>
      </Card>
      <Modal open={show} onClose={() => setShow(false)} title="Panel update" size="lg" footer={<Button onClick={() => setShow(false)}>Close</Button>}>
        <AnimatePresence initial={false}>
          <motion.div layout className="mb-3 flex items-center gap-2 text-sm">
            {update?.running || !update?.log?.length ? <><RefreshCw className="size-4 animate-spin text-sky-300" />Waiting for the update service...</>
              : update?.error ? <span className="text-red-300">{update.error}</span> : <><CheckCircle2 className="size-4 text-beam-online" />Done</>}
          </motion.div>
        </AnimatePresence>
        <pre className="max-h-[50vh] overflow-auto rounded-lg border border-ink-700 bg-ink-950 p-3 font-mono text-xs text-ink-200">{(update?.log || []).join('\n') || '...'}</pre>
      </Modal>
    </div>
  );
}

