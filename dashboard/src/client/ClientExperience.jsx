import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { accessRequest } from '../accessApi.js';
import '../landing/admin.css';
import '../index.css';
import './client.css';

const CargoMap = lazy(() => import('../components/CargoMap.jsx'));
const date = seconds => Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'Not available';
const measured = (value, unit) => Number.isFinite(value) ? `${value.toFixed(1)}${unit}` : '—';
const oracleLabels = { AWAITING_EVIDENCE: 'Awaiting evidence', MONITORING: 'Monitoring', CLAIM_APPROVED: 'Trigger checks met', CLAIM_SETTLED: 'Claim settled', POLICY_UNAVAILABLE: 'Policy setup pending', SETTLEMENT_PENDING: 'Settlement pending', SENSOR_UNAVAILABLE: 'Sensor unavailable', INFERENCE_UNAVAILABLE: 'Evaluation unavailable', ORACLE_SIGNATURES_REQUIRED: 'Awaiting oracle signatures', JOURNEY_COMPLETED: 'Journey completed' };
const emptyReading = { online: false, temp: null, hum: null, lat: null, lng: null, updated: 0 };

function Logo() {
  return <a className="di-brand" href="#home" aria-label="De-Insure home"><span className="di-brand-mark"><Icon name="shield" size={25} /></span>de-insure<span className="di-brand-period">.</span></a>;
}

function Policy({ policy = {} }) {
  return <section className="cp-panel"><div className="cp-panel-title"><h2>Your policy</h2><Icon name="shield" size={22} /></div>{policy.available ? <><span className="cp-policy-state">{policy.state || 'Unknown'}</span><dl className="cp-details"><div><dt>Coverage</dt><dd>{policy.coverage_eth ?? '—'} {policy.native_symbol || 'test currency'}</dd></div><div><dt>Premium</dt><dd>{policy.premium_eth ?? '—'} {policy.native_symbol || 'test currency'}</dd></div><div><dt>Network</dt><dd>{policy.network_name || 'Not available'}</dd></div><div><dt>Journey</dt><dd>{policy.journey_id ?? '—'}</dd></div></dl><p className="cp-panel-note">{policy.claim_pending ? 'A claim is being processed. Settlement is confirmed only after a mined receipt.' : 'Policy state is read from the assigned, verified contract journey.'}</p></> : <div className="cp-empty"><Icon name="shield" size={34} /><h3>Awaiting policy details</h3><p>{policy.reason || 'Your administrator has not assigned a policy yet.'}</p></div>}</section>;
}

function Oracles({ oracle = {} }) {
  const names = [['ORACLE_A', 'Device integrity'], ['ORACLE_B', 'Evidence window'], ['ORACLE_C', 'Temperature rule']];
  return <section className="cp-panel"><div className="cp-panel-title"><h2>Oracle state</h2><span className="cp-tag">{oracleLabels[oracle.status] || 'Awaiting evidence'}</span></div><div className="cp-oracle-list">{names.map(([key, label]) => {
    const evaluation = oracle.node_evaluations?.find(node => node.node_id === key);
    return <div key={key}><span className={`cp-check ${evaluation?.vote ? 'cp-check-ready' : ''}`}><Icon name={evaluation?.vote ? 'check' : 'activity'} size={17} /></span><div><strong>{label}</strong><p>{evaluation?.reason || 'Waiting for fresh evidence from your assigned device.'}</p></div><span className="cp-oracle-result">{!evaluation ? 'Waiting' : evaluation.vote ? 'Passed' : 'Not triggered'}</span></div>;
  })}</div><div className="cp-votes"><span>On-chain oracle votes</span><strong>{Number.isInteger(oracle.onchain_votes) ? `${oracle.onchain_votes} / 3` : 'Not available'}</strong></div><p className="cp-panel-note">Rule evaluations and mined contract votes are shown separately. A passed check alone does not mean a payout.</p></section>;
}

function ClientDashboard({ client, onExpired, onLogout, signingOut, logoutError }) {
  const [view, setView] = useState('overview');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(true);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true, timer;
    const controller = new AbortController();
    const poll = async () => {
      if (document.hidden) { timer = setTimeout(poll, 8000); return; }
      setRefreshing(true);
      try {
        const result = await accessRequest('/api/client/dashboard', undefined, controller.signal);
        if (current) { setData(result); setError(''); }
      } catch (failure) {
        if (!current) return;
        setData(null);
        if (failure.status === 401) { onExpired(); return; }
        setError(failure.message || 'Your shipment could not be refreshed. Retrying automatically.');
      } finally {
        if (current) { setRefreshing(false); timer = setTimeout(poll, 8000); }
      }
    };
    void poll();
    return () => { current = false; controller.abort(); clearTimeout(timer); };
  }, [reload, onExpired]);
  const reading = data?.reading || emptyReading;
  const location = data?.location || {};
  const details = data?.client || client;
  const nav = [['overview', 'Shipment overview', 'grid'], ['location', 'Cargo location', 'pin'], ['coverage', 'Policy & oracles', 'shield']];
  const map = <Suspense fallback={<div className="cp-map-loading" role="status">Loading your cargo map…</div>}><CargoMap records={data?.records || []} reading={reading} expanded={view === 'location'} /></Suspense>;
  return <div className="cp-page"><a className="skip-link" href="#cp-main" onClick={event => { event.preventDefault(); document.getElementById('cp-main')?.focus(); }}>Skip to shipment</a><aside className="cp-sidebar"><Logo /><div className="cp-workspace-label"><Icon name="truck" size={21} /><span>Client workspace<small>Your assigned shipment</small></span></div><nav aria-label="Client navigation">{nav.map(([key, label, icon]) => <button key={key} className={view === key ? 'cp-nav-active' : ''} aria-current={view === key ? 'page' : undefined} onClick={() => setView(key)}><Icon name={icon} size={19} />{label}</button>)}</nav><div className="cp-account"><span className="cp-avatar">{client.name?.split(' ').map(word => word[0]).join('').slice(0, 2).toUpperCase()}</span><div><strong>{client.name}</strong><small>{client.username}</small></div></div><button className="cp-signout" onClick={onLogout} disabled={signingOut}><Icon name="logout" size={18} />{signingOut ? 'Signing out…' : 'Sign out'}</button></aside>
    <div className="cp-workspace"><header className="cp-topbar"><span>Client workspace <span>/</span> {nav.find(([key]) => key === view)?.[1]}</span><a href="#home">Back to De-Insure</a></header><main id="cp-main" tabIndex="-1"><div className="cp-heading"><div><h1>{view === 'overview' ? `Hello, ${client.name?.split(' ')[0] || 'there'}.` : view === 'location' ? 'Your cargo, located.' : 'Coverage with clarity.'}</h1><p>{view === 'overview' ? 'A clear view of your shipment, its condition and its protection.' : view === 'location' ? 'Recorded device positions from your assigned shipment window.' : 'Your assigned policy and the evidence checks behind it.'}</p></div><button className="cp-refresh" disabled={refreshing} onClick={() => setReload(value => value + 1)}><Icon name="activity" size={17} />{refreshing ? 'Refreshing…' : 'Refresh'}</button></div>
      {(error || logoutError) && <div className="cp-notice cp-notice-error" role="alert">{error || logoutError}</div>}
      {data && !data.service_available && <div className="cp-notice" role="status">Live monitoring is temporarily unavailable. Readings and policy state cannot be confirmed.</div>}
      <div className="cp-shipment-bar"><div><Icon name="truck" size={22} /><span><strong>{details.shipment_ref}</strong><small>{details.device_id}</small></span></div><span className={`cp-tag ${reading.online ? 'cp-tag-green' : ''}`}>{reading.online ? 'Device online' : 'Awaiting device'}</span></div>
      {view === 'overview' && <div className="cp-metrics"><div><span>Temperature</span><strong>{measured(reading.temp, '°C')}</strong><small>Target {details.min_temp}–{details.max_temp}°C</small></div><div><span>Humidity</span><strong>{measured(reading.hum, '%')}</strong><small>Relative humidity</small></div><div><span>Cargo condition</span><strong className="cp-metric-copy">{data?.cargo_status || 'Awaiting readings'}</strong><small>Based on the assigned temperature target</small></div><div><span>Latest observation</span><strong className="cp-metric-copy">{date(reading.updated)}</strong><small>Fresh, assigned device evidence only</small></div></div>}
      {view !== 'coverage' && <div className={`cp-main-grid ${view === 'location' ? 'cp-location-grid' : ''}`}><div className="cp-map-wrap">{map}</div><section className="cp-panel"><div className="cp-panel-title"><h2>Shipment details</h2><Icon name="truck" size={23} /></div><dl className="cp-details"><div><dt>Cargo condition</dt><dd>{data?.cargo_status || 'Awaiting readings'}</dd></div><div><dt>Location</dt><dd>{location.available ? location.current ? 'Current GPS fix' : 'Last recorded GPS fix' : 'Awaiting GPS fix'}</dd></div>{location.available && <><div><dt>Coordinates</dt><dd>{location.lat.toFixed(5)}, {location.lng.toFixed(5)}</dd></div><div><dt>Location captured</dt><dd>{date(location.captured_at)}</dd></div></>}<div><dt>Shipment starts</dt><dd>{date(details.starts_at)}</dd></div><div><dt>Shipment ends</dt><dd>{date(details.ends_at)}</dd></div><div><dt>Policy status</dt><dd>{data?.policy?.available ? data.policy.state : 'Awaiting assigned policy'}</dd></div></dl><p className="cp-panel-note">No GPS fix means no assumed position, route or arrival time.</p></section></div>}
      {view !== 'location' && <div className="cp-bottom-grid"><Oracles oracle={data?.oracle} /><Policy policy={data?.policy} /></div>}
      <footer className="cp-footer"><span><Icon name="shield" size={16} />Your assigned shipment. Verified evidence.</span><span>For access or shipment changes, contact your administrator.</span></footer>
    </main></div></div>;
}

export default function ClientExperience({ loginPage = false }) {
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(!loginPage);
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false), epoch = useRef(0), title = useRef(null);
  const expiredHandler = useCallback(() => { setSession(null); setError('Your access changed or your session expired. Please sign in again.'); }, []);
  useEffect(() => {
    document.documentElement.classList.add('di-client-surface');
    let current = true;
    const controller = new AbortController();
    if (!loginPage) accessRequest('/api/client/session', undefined, controller.signal).then(result => {
      if (current) setSession(result.authenticated ? result : null);
    }).catch(failure => { if (current) setError(failure.message); }).finally(() => { if (current) setChecking(false); });
    return () => { current = false; ++epoch.current; controller.abort(); document.documentElement.classList.remove('di-client-surface'); };
  }, [loginPage]);
  useEffect(() => { if (!checking && !session) title.current?.focus({ preventScroll: true }); }, [checking, session]);
  const signIn = async event => {
    event.preventDefault();
    if (lock.current) return;
    const form = event.currentTarget, values = new FormData(form), version = ++epoch.current;
    lock.current = true; setBusy(true); setError('');
    try {
      await accessRequest('/api/client/login', { username: String(values.get('username')).trim(), password: String(values.get('password')) });
      const verified = await accessRequest('/api/client/session');
      if (version !== epoch.current) return;
      if (!verified.authenticated || !verified.client) throw new Error('Your client session could not be verified. Please retry.');
      form.reset();
      if (loginPage) window.location.hash = '/client-dashboard';
      else setSession(verified);
    } catch (failure) { if (version === epoch.current) setError(failure.message || 'Client sign-in is unavailable. Please retry.'); }
    finally { lock.current = false; if (version === epoch.current) setBusy(false); }
  };
  const signOut = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await accessRequest('/api/client/logout', {}); setSession(null); window.location.hash = '/client-login'; }
    catch (failure) { setError(`Sign-out could not be completed. ${failure.message}`); }
    finally { lock.current = false; setBusy(false); }
  };
  if (checking) return <div className="di-loading" role="status"><span className="di-loading-mark" /><h1>Opening your client workspace</h1><p>Checking your assigned shipment access.</p></div>;
  if (session) return <ClientDashboard client={session.client} onExpired={expiredHandler} onLogout={signOut} signingOut={busy} logoutError={error} />;
  return <div className="di-admin-page cp-login"><header className="di-admin-header"><Logo /><a href="#home" className="di-admin-back">Back to website</a></header><main className="di-admin-layout"><section className="di-admin-story" aria-label="Your client workspace"><img src="/landing/cargo-port.webp" alt="Shipping containers at a cargo terminal" width="1600" height="1067" /><div className="di-admin-story-shade" /><div className="di-admin-story-content"><Icon name="truck" size={43} /><h2>Your shipment.<br />Always in view.</h2><p>Follow the conditions, understand the coverage and see the evidence behind every decision.</p><div className="di-admin-capabilities"><span><Icon name="pin" size={18} />Recorded cargo location</span><span><Icon name="activity" size={18} />Oracle and cargo state</span><span><Icon name="shield" size={18} />Your assigned policy</span></div></div><span className="di-admin-story-footer">De-Insure / Client workspace</span></section><section className="di-admin-form-section" aria-labelledby="cp-login-title"><div className="di-admin-form-wrap"><span className="di-admin-emblem"><Icon name="user" size={28} /></span><h1 id="cp-login-title" ref={title} tabIndex="-1">Client login</h1><p>Use the username and password provided by your administrator to view your assigned shipment.</p><form onSubmit={signIn} aria-busy={busy}><label htmlFor="cp-username">Username</label><input id="cp-username" name="username" autoComplete="username" placeholder="Your client username" required maxLength={48} disabled={busy} /><label htmlFor="cp-password">Password</label><div className="di-admin-password"><input id="cp-password" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" placeholder="Your client password" required maxLength={128} disabled={busy} /><button type="button" aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? 'Hide' : 'Show'}</button></div>{error && <p className="di-admin-error" role="alert">{error}</p>}<button className="di-admin-submit" disabled={busy}>{busy ? 'Verifying access…' : 'Log in to client dashboard'}</button></form><p className="di-admin-privacy"><Icon name="shield" size={17} /><span>Only your assigned shipment is visible.<br />No wallet connection is required.</span></p><div className="di-admin-client">Need login details or a password reset?<br />Contact your administrator.</div></div></section></main><footer className="di-admin-footer">Signed evidence. Transparent decisions.</footer></div>;
}
