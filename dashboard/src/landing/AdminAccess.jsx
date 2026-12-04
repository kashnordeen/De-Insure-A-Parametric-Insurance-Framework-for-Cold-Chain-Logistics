import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import './admin.css';

async function adminRequest(action, body) {
  let response, data;
  try {
    response = await fetch(`/api/admin/${action}`, {
      method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
    });
    data = await response.json();
  } catch {
    throw new Error('Administrator sign-in is unavailable. Start the private gateway and try again.');
  }
  if (!response.ok) throw new Error(data.message || 'Administrator sign-in is unavailable. Please try again.');
  return data;
}

export default function AdminAccess({ page, children, navigate }) {
  const [status, setStatus] = useState(page === 'admin-login' ? 'login' : 'checking');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const lock = useRef(false), epoch = useRef(0), heading = useRef(null);
  useEffect(() => {
    let current = true;
    if (page === 'admin-login') return () => { ++epoch.current; };
    let pending = false;
    const check = async () => {
      if (pending) return;
      pending = true;
      const version = epoch.current;
      try {
        const session = await adminRequest('session');
        if (current && version === epoch.current) { setStatus(session.authenticated === true ? 'authenticated' : 'login'); setError(''); }
      } catch (failure) {
        if (current && version === epoch.current) { setStatus('login'); setError(failure.message); }
      } finally { pending = false; }
    };
    void check();
    const timer = setInterval(check, 60000);
    const focus = () => { if (!document.hidden) void check(); };
    document.addEventListener('visibilitychange', focus);
    return () => { current = false; ++epoch.current; clearInterval(timer); document.removeEventListener('visibilitychange', focus); };
  }, [page]);
  useEffect(() => {
    if (status === 'login') heading.current?.focus({ preventScroll: true });
  }, [status]);

  const submit = async event => {
    event.preventDefault();
    if (lock.current) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const version = ++epoch.current;
    lock.current = true; setBusy(true); setError('');
    try {
      const result = await adminRequest('login', { username: String(fields.get('username')).trim(), password: String(fields.get('password')) });
      if (version !== epoch.current) return;
      if (result.authenticated !== true) throw new Error('The service could not verify your administrator session. Please retry.');
      form.reset();
      if (page === 'admin-login') navigate('/dashboard');
      else setStatus('authenticated');
    } catch (failure) {
      if (version === epoch.current) setError(failure.message);
    } finally {
      lock.current = false; if (version === epoch.current) setBusy(false);
    }
  };
  const logout = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await adminRequest('logout', {});
      setStatus('login'); navigate('/admin-login');
    } catch (failure) {
      setError(`Sign-out failed. ${failure.message}`);
    } finally { lock.current = false; setBusy(false); }
  };
  if (status === 'checking') return <div className="di-loading" role="status"><span className="di-loading-mark" /><h1>Checking administrator access</h1><p>Verifying your dashboard session.</p><a href="#home">Return to De-Insure</a></div>;
  if (status === 'authenticated') return <>{error && <div className="di-admin-session-error" role="alert">{error}</div>}{children({ logout, busy })}</>;
  return <div className="di-admin-page">
    <header className="di-admin-header"><a className="di-brand" href="#home"><span className="di-brand-mark"><Icon name="shield" size={25} /></span>de-insure<span className="di-brand-period">.</span></a><a href="#home" className="di-admin-back">Back to website</a></header>
    <main className="di-admin-layout"><section className="di-admin-story" aria-label="Administrator workspace"><img src="/landing/cargo-port.webp" width="1600" height="1067" alt="Shipping containers at a cargo terminal" /><div className="di-admin-story-shade" /><div className="di-admin-story-content"><Icon name="shield" size={42} /><h2>A clear view.<br />A confident decision.</h2><p>Your control center for cargo conditions, signed evidence and policy activity.</p><div className="di-admin-capabilities"><span><Icon name="temp" size={18} />Monitor cargo conditions</span><span><Icon name="shield" size={18} />Review verified evidence</span><span><Icon name="wallet" size={18} />Manage policy activity</span></div></div><span className="di-admin-story-footer">De-Insure / Administrator workspace</span></section>
      <section className="di-admin-form-section" aria-labelledby="di-admin-title"><div className="di-admin-form-wrap"><span className="di-admin-emblem"><Icon name="user" size={28} /></span><h1 id="di-admin-title" ref={heading} tabIndex="-1">Log in to dashboard</h1><p>Welcome back. Enter your administrator credentials to access your monitoring workspace.</p><form onSubmit={submit} aria-busy={busy}>
        <label htmlFor="di-admin-username">Username</label><input id="di-admin-username" name="username" autoComplete="username" placeholder="Enter your username" required maxLength={64} disabled={busy} aria-describedby={error ? 'di-admin-error' : undefined} />
        <label htmlFor="di-admin-password">Password</label><div className="di-admin-password"><input id="di-admin-password" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" required maxLength={128} disabled={busy} aria-describedby={error ? 'di-admin-error' : undefined} /><button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible}>{visible ? 'Hide' : 'Show'}</button></div>
        {error && <p className="di-admin-error" id="di-admin-error" role="alert">{error}</p>}
        <button type="submit" className="di-admin-submit" disabled={busy}>{busy ? <><span className="di-admin-spinner" />Verifying credentials…</> : 'Log in to dashboard'}</button>
      </form><p className="di-admin-privacy"><Icon name="shield" size={17} /><span>Secure administrator access.<br />Your password stays out of browser storage.</span></p><div className="di-admin-client">Tracking your own shipment? <a href="#/client-login">Client login</a></div></div></section>
    </main><footer className="di-admin-footer">Signed evidence. Transparent decisions.</footer>
  </div>;
}
