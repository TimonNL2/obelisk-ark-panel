import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, LogIn, ShieldCheck } from 'lucide-react';
import { post } from '../lib/api.js';
import { Alert, Button, Field, Input, easeOut } from '../components/ui.jsx';
import Obelisk from '../components/Obelisk.jsx';

const LIT = { key: 'online', color: 'var(--color-brand-400)', live: false };

export default function Login({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/auth/login', { username, password, ...(needsCode ? { code } : {}) });
      setPassword('');
      await onLogin();
    } catch (err) {
      if (err.data?.needsCode) {
        setNeedsCode(true);
      } else {
        setError(err.message);
        if (needsCode) setCode('');
      }
    } finally {
      setBusy(false);
    }
  };

  const back = () => { setNeedsCode(false); setCode(''); setError(null); };

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <Obelisk info={LIT} height={150} width={40} delay={0.1} />
          <motion.h1 className="mt-5 text-[34px] font-semibold leading-none" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5, duration: 0.5, ease: easeOut }}>
            Obelisk
          </motion.h1>
          <motion.p className="mt-2 text-sm text-ink-300" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7, duration: 0.5 }}>
            Sign in to manage your ARK servers
          </motion.p>
        </div>
        <motion.form onSubmit={submit} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6, duration: 0.5, ease: easeOut }}
          className="surface space-y-4 overflow-hidden rounded-2xl border border-ink-700 p-6">
          {error && <Alert type="error">{error}</Alert>}
          <AnimatePresence mode="wait" initial={false}>
            {!needsCode ? (
              <motion.div key="pw" className="space-y-4" initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.2 }}>
                <Field label="Username" htmlFor="u">
                  <Input id="u" autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
                </Field>
                <Field label="Password" htmlFor="p">
                  <Input id="p" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                </Field>
              </motion.div>
            ) : (
              <motion.div key="code" className="space-y-4" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.2 }}>
                <div className="flex items-start gap-3 text-sm text-ink-200">
                  <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand-400" />
                  <p>Enter the 6-digit code from your authenticator app. Lost your phone? Use one of your recovery codes.</p>
                </div>
                <Field label="Code" htmlFor="c">
                  <Input id="c" autoFocus autoComplete="one-time-code" inputMode="text" maxLength={20} value={code}
                    onChange={(e) => setCode(e.target.value)} placeholder="123456" className="text-center font-display text-xl tracking-[0.3em]" required />
                </Field>
                <button type="button" onClick={back} className="inline-flex items-center gap-1 text-xs text-ink-400 hover:text-ink-100"><ArrowLeft className="size-3.5" />Back</button>
              </motion.div>
            )}
          </AnimatePresence>
          <Button type="submit" variant="primary" size="lg" className="w-full justify-center" loading={busy} icon={needsCode ? ShieldCheck : LogIn}>
            {needsCode ? 'Verify' : 'Sign in'}
          </Button>
        </motion.form>
        <p className="mt-6 text-center text-xs leading-relaxed text-ink-400">
          Forgot your password? Run <code className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-ink-200">sudo arkpanel reset-password &lt;user&gt;</code> on the server.
        </p>
      </div>
    </div>
  );
}
