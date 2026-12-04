import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import useLiveData from './useLiveData.js';
import useBrowserWallet from './useBrowserWallet.js';
import { telemetrySourceLabel } from './telemetry.js';
import { cargoAlerts, cargoLocation } from './cargo.js';
import TelemetryChart from './components/TelemetryChart.jsx';
import PacketTable from './components/PacketTable.jsx';
import WalletPanel, { shortAddress } from './components/WalletPanel.jsx';
import ClientPortal from './components/ClientPortal.jsx';
import Icon from './components/Icon.jsx';
import './index.css';
const CargoMap = lazy(() => import('./components/CargoMap.jsx'));
const AdminClients = lazy(() => import('./components/AdminClients.jsx'));
const navigation = [['overview', 'Overview', 'grid', 'OPERATIONS'], ['tracking', 'Live tracking', 'truck'], ['telemetry', 'Sensor evidence', 'chart'], ['alerts', 'Alerts', 'bell'], ['wallet', 'Policy & wallet', 'wallet', 'INSURANCE'], ['clients', 'Clients & access', 'user'], ['system', 'System readiness', 'settings', 'WORKSPACE']];
const titles = {
  overview: ['Cargo overview', 'Your shipment, its condition, and its protection. All in one view.'],
  tracking: ['Live cargo tracking', 'Follow verified GPS fixes from your ESP32 cargo device.'],
  telemetry: ['Sensor evidence', 'Explore signed observations and export the records behind each decision.'],
  alerts: ['Alerts & attention', 'Current conditions that need a closer look.'],
  wallet: ['Policy & wallet', 'Manage coverage and review every transaction before you sign.'],
  clients: ['Clients & access', 'Issue client credentials and control which shipment each client can view.'],
  client: ['Client workspace', 'Your shipment and policy, connected to your verified client wallet.'],
  system: ['System readiness', 'Check your device, services, and physical setup before the demo.']
};
const number = (value, suffix = '') => Number.isFinite(value) ? `${value.toFixed(1)}${suffix}` : '—';
const readable = status => String(status || 'Awaiting data').replaceAll('_', ' ').toLowerCase();
function Trend({
  records,
  field
}) {
  const values = records.slice(-24).map(row => row[field]).filter(Number.isFinite);
  if (values.length < 2) return <span className="metric-no-trend">Awaiting trend</span>;
  const min = Math.min(...values),
    range = Math.max(...values) - min || 1;
  return <svg className="metric-trend" viewBox="0 0 90 30" aria-label="Recent sensor trend" role="img"><polyline points={values.map((value, i) => `${i / (values.length - 1) * 90},${26 - (value - min) / range * 22}`).join(' ')} /></svg>;
}
function Metrics({
  reading,
  records,
  decision
}) {
  const risk = reading.online && Number.isFinite(decision.risk_probability) ? decision.risk_probability : null;
  const metrics = [['Temperature', number(reading.temp, '°C'), reading.temp === null ? 'Sensor unavailable' : reading.temp > 15 ? 'Thermal threshold exceeded' : reading.temp >= 2 && reading.temp <= 8 ? 'Within target · 2–8°C' : 'Outside target · 2–8°C', 'temp', reading.temp !== null && (reading.temp < 2 || reading.temp > 8)], ['Relative humidity', number(reading.hum, '%'), reading.hum === null ? 'Sensor unavailable' : 'Verified sensor reading', 'drop', false, 'hum'], ['Device battery', number(reading.battery, '%'), reading.battery === null ? 'Wiring check required' : 'Voltage-based estimate', 'battery'], ['Model risk estimate', risk === null ? '—' : `${(risk * 100).toFixed(1)}%`, risk === null ? 'Awaiting fresh readings' : 'Synthetic model · uncalibrated', 'activity', risk !== null && risk > .5]];
  return <div className="metric-strip">{metrics.map(([label, value, detail, icon, warning, field]) => <section className={`metric-block ${warning ? 'metric-warning' : ''}`} key={label}><div className="metric-label"><span>{label}</span><Icon name={icon} size={19} /></div><div className="metric-value"><strong>{value}</strong>{['temp', 'hum'].includes(field || icon) ? <Trend records={records} field={field || icon} /> : <span className="metric-symbol"><Icon name={icon} size={25} /></span>}</div><small><i className={warning ? 'warm' : ''} />{detail}</small></section>)}</div>;
}
function ShipmentDetails({
  reading,
  policy,
  records,
  onPolicy
}) {
  const location = cargoLocation(records, reading);
  return <section className="panel shipment-panel"><div className="panel-heading"><div><span className="eyebrow">SHIPMENT DETAILS</span><h2>Monitored cargo</h2></div><span className="shipment-icon"><Icon name="truck" size={23} /></span></div><div className="shipment-identity"><strong>{reading.device_id || 'ESP32 cargo device'}</strong><span className={`status ${reading.online ? 'positive' : 'neutral'}`}><span className={`connection-dot ${reading.online ? 'online' : ''}`} />{reading.online ? 'Device online' : 'Awaiting device'}</span></div>
    <dl className="shipment-details"><div><dt>Location</dt><dd>{location.label}</dd></div><div><dt>Last packet</dt><dd>{reading.updated ? new Date(reading.updated * 1000).toLocaleTimeString() : 'Awaiting data'}</dd></div><div><dt>Sequence</dt><dd className="mono">{reading.seq ?? '—'}</dd></div><div><dt>Policy status</dt><dd>{policy.loading ? 'Checking…' : policy.connected ? policy.state : 'Chain offline'}</dd></div><div><dt>Coverage</dt><dd>{policy.connected ? `${policy.coverage_eth} test ETH` : 'Unavailable'}</dd></div><div><dt>Evidence</dt><dd>{reading.online ? 'Signature verified' : 'No fresh packet'}</dd></div></dl>
    <div className="shipment-bottom"><span><Icon name="shield" size={17} />Three-oracle policy checks</span><button className="text-button" onClick={onPolicy}>View policy<Icon name="arrow" size={16} /></button></div></section>;
}
function Alerts({
  alerts,
  navigate,
  compact = false
}) {
  return <section className="panel alerts-panel"><div className="panel-heading"><div><span className="eyebrow">ATTENTION CENTER</span><h2>Current alerts <span className="count-tag">{alerts.length}</span></h2></div>{compact && <button className="text-button" onClick={() => navigate('alerts')}>View all<Icon name="arrow" size={15} /></button>}</div><div className="alert-list">{(compact ? alerts.slice(0, 3) : alerts).map(alert => <button className="alert-item" key={alert.id} onClick={() => navigate(alert.action)}><span className={`alert-icon ${alert.level}`}><Icon name={alert.id === 'gps' ? 'pin' : alert.id === 'temp' ? 'temp' : 'bell'} size={18} /></span><span><strong>{alert.title}</strong><small>{alert.detail}</small></span><Icon name="arrow" size={16} /></button>)}{!alerts.length && <div className="empty-state"><Icon name="check" size={27} /><strong>No active telemetry alerts</strong><p>New conditions will appear here as readings arrive.</p></div>}</div></section>;
}
function DecisionPanel({
  decision,
  policy
}) {
  return <section className="panel decision-panel"><div className="panel-heading"><div><span className="eyebrow">POLICY INTELLIGENCE</span><h2>Oracle decisions</h2></div><span className="status neutral">{policy.connected ? `${policy.vote_count ?? 0} / 3 mined votes` : 'Chain offline'}</span></div><div className="decision-list">{(decision.node_evaluations || []).map(node => <div key={node.node_id}><span className={`check-token ${node.vote ? 'positive' : ''}`}><Icon name={node.vote ? 'check' : 'activity'} size={15} /></span><span><strong>{node.node_id?.replace('ORACLE_', 'Oracle ')}</strong><small>{node.reason}</small></span><span className={`status ${node.vote ? 'positive' : 'neutral'}`}>{node.vote ? 'Passed' : 'Not passed'}</span></div>)}</div><p className="decision-caption">{policy.connected && policy.state === 'Created' ? 'Awaiting coverage funding.' : policy.connected && policy.state === 'Funded' ? 'Awaiting the client premium.' : `${readable(decision.status)}.`} Evaluations become on-chain votes only after transit begins. Model output is an estimate, not a measured cargo shelf life.</p></section>;
}
function SystemReadiness({
  data,
  wallet
}) {
  const [oled, setOled] = useState(false);
  const [copied, setCopied] = useState(false);
  const checks = [['Telemetry API', data.apiOnline, 'Local service health check'], ['Cargo device', data.reading.online, 'Fresh, signed ESP32 telemetry'], ['Temperature & humidity', data.reading.temp !== null && data.reading.hum !== null, 'Both sensors report valid readings'], ['Local policy', data.policy.connected && data.policy.deployment_verified, 'Current deployment and participants verified'], ['Browser wallet', wallet?.chainId === 31337, 'Connected to local test chain 31337'], ['OLED display', oled, 'Manual confirmation after soldering and a display test']];
  return <><div className="readiness-banner"><div><span className="eyebrow">PRE-DEMO CHECK</span><h2>{checks.filter(([, okay]) => okay).length} of {checks.length} checks ready</h2><p>Live service checks plus your physical display confirmation.</p></div><Icon name="settings" size={40} /></div><section className="panel checklist">{checks.map(([label, okay, detail]) => <div key={label}><span className={`check-token ${okay ? 'positive' : ''}`}><Icon name={okay ? 'check' : 'activity'} size={16} /></span><span><strong>{label}</strong><small>{detail}</small></span><span className={`status ${okay ? 'positive' : 'neutral'}`}>{okay ? 'Ready' : 'Needs attention'}</span></div>)}</section><label className="manual-check"><input type="checkbox" checked={oled} onChange={event => setOled(event.target.checked)} />I have soldered the OLED and verified it on the actual board.</label><div className="lower-grid"><section className="panel setup-panel"><span className="eyebrow">LOCAL TELEMETRY</span><h2>Signed USB startup</h2><p>Keep the ESP32 connected and close other serial monitors. Change COM4 if the detected port differs.</p><code className="command">.\start_deinsure.bat --demo-chain --serial-port COM4</code><button className="button secondary" onClick={async () => {
          try {
            await navigator.clipboard.writeText('.\\start_deinsure.bat --demo-chain --serial-port COM4');
            setCopied(true);
          } catch {
            setCopied(false);
          }
        }}>{copied ? 'Command copied' : 'Copy startup command'}</button><p className="subtle">The repaired USB listener initializes the device clock if it is unset.</p></section><section className="panel setup-panel"><span className="eyebrow">PHYSICAL & CLOUD CHECKS</span><h2>Finish the remaining connections</h2><p>Replacement AWS certificate upload, battery wiring/calibration, GPS reception, and the detached OLED still need verification.</p><span className="status neutral">{readable(data.health.transport_status)}</span><p className="subtle">USB delivery does not establish that AWS delivery is working.</p></section></div></>;
}
export default function App({ initialPage = 'overview', onHome, onAdminLogout, adminBusy = false, onAdminNavigate }) {
  const [page, setPage] = useState(initialPage),
    [menu, setMenu] = useState(false),
    [clock, setClock] = useState(new Date());
  const menuButton = useRef(null),
    sidebar = useRef(null);
  const data = useLiveData(),
    browserWallet = useBrowserWallet();
  const {
    reading,
    health,
    policy,
    decision,
    records,
    apiOnline
  } = data;
  const alerts = cargoAlerts(data);
  useEffect(() => { document.getElementById('main-content')?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!menu) return;
    const close = () => {
      setMenu(false);
      menuButton.current?.focus();
    };
    sidebar.current?.querySelector('button')?.focus();
    const key = event => {
      if (event.key === 'Escape') close();
      if (event.key === 'Tab' && window.matchMedia('(max-width: 760px)').matches) {
        const items = [...sidebar.current.querySelectorAll('button,a')].filter(element => element.getClientRects().length);
        const first = items[0],
          last = items.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [menu]);
  const navigate = next => {
    if (onAdminNavigate && next !== 'client') { onAdminNavigate(next); return; }
    setPage(next);
    if (menu) {
      setMenu(false);
      menuButton.current?.focus();
    }
  };
  const map = expanded => <Suspense fallback={<section className="panel map-loading" aria-busy="true"><Icon name="pin" size={28} /><strong>Loading cargo map…</strong></section>}><CargoMap records={records} reading={reading} expanded={expanded} /></Suspense>;
  return <div className="app-shell"><a className="skip-link" href="#main-content">Skip to content</a>{menu && <button className="nav-backdrop" aria-label="Close navigation" onClick={() => {
      setMenu(false);
      menuButton.current?.focus();
    }} />}
    <aside ref={sidebar} id="workspace-navigation" className={`sidebar ${menu ? 'mobile-open' : ''}`} aria-label="Workspace navigation"><div className="brand-row"><button className="brand" onClick={() => navigate('overview')} aria-label="De-Insure overview"><span className="brand-symbol"><Icon name="shield" size={25} /></span><span>De-Insure<small>CARGO ASSURANCE</small></span></button><button className="icon-button mobile-close" aria-label="Close navigation" onClick={() => {
          setMenu(false);
          menuButton.current?.focus();
        }}><Icon name="close" /></button></div>
      <div className="workspace-label"><span className="workspace-square"><Icon name="truck" size={19} /></span><span>Cold-chain workspace<small>Local demonstration</small></span></div><nav aria-label="Main navigation">{navigation.map(([key, label, icon, group]) => <div key={key}>{group && <span className="nav-heading">{group}</span>}<button className={`nav-item ${page === key ? 'active' : ''}`} aria-current={page === key ? 'page' : undefined} onClick={() => navigate(key)}><Icon name={icon} size={19} /><span>{label}</span>{key === 'alerts' && alerts.length > 0 && <span className="nav-count">{alerts.length}</span>}</button></div>)}</nav>
      <div className="sidebar-device"><div><span className={`connection-dot ${reading.online ? 'online' : ''}`} /><strong>{reading.online ? 'Cargo device online' : 'Waiting for device'}</strong></div><small>{reading.device_id || 'ESP32 · signed telemetry'}</small><span>{telemetrySourceLabel(health.telemetry_source)}</span></div><div className="sidebar-footer"><span className="avatar">DI</span><span>Demo workspace<small>Local test funds only</small></span><span className="version-tag">v1.0</span></div></aside>
    <div className="workspace"><header className="topbar"><div className="topbar-location">{onHome && <button className="workspace-home" onClick={onHome} aria-label="Return to De-Insure landing page"><Icon name="shield" size={18} /><span>Home</span></button>}<button className="icon-button mobile-menu" ref={menuButton} aria-label="Open navigation" aria-controls="workspace-navigation" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="menu" /></button><span className="breadcrumb">Workspace<span>/</span><strong>{navigation.find(([key]) => key === page)?.[1]}</strong></span></div><div className="topbar-right">{onAdminLogout && <button className="workspace-home" onClick={onAdminLogout} disabled={adminBusy}><Icon name="logout" size={17} /><span>{adminBusy ? 'Signing out…' : 'Sign out'}</span></button>}<span className={`service-pill ${apiOnline ? 'connected' : ''}`}><span className={`connection-dot ${apiOnline ? 'online' : ''}`} />{apiOnline === null ? 'Connecting' : apiOnline ? 'Services online' : 'Service offline'}</span><button className="icon-button alert-button" aria-label={`Open alerts, ${alerts.length} active`} onClick={() => navigate('alerts')}><Icon name="bell" />{alerts.length > 0 && <span className="notification-dot" />}</button><button className="wallet-top" aria-label="Open policy and wallet" onClick={() => navigate('wallet')}><Icon name="wallet" size={17} /><span>{browserWallet.wallet ? shortAddress(browserWallet.wallet.address) : 'Connect wallet'}</span></button><button className={`client-top ${page === 'client' ? 'selected' : ''}`} onClick={() => { window.location.hash = '/client-login'; }}><Icon name="user" size={17} /><span>Client login</span></button></div></header>
      <main id="main-content" tabIndex="-1"><div className="page-heading"><div><span className="eyebrow">COLD-CHAIN OPERATIONS</span><h1>{titles[page][0]}</h1><p>{titles[page][1]}</p></div><div className="heading-meta"><span>{clock.toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                year: 'numeric'
              })}</span><small>{clock.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit'
              })} · Local time</small></div></div>
      {apiOnline === false && <div className="notice warning" role="status"><strong>Live telemetry service is unavailable.</strong><span>Start the local launcher to restore readings, decisions, and policy status.</span></div>}
      {['overview', 'telemetry', 'tracking'].includes(page) && <Metrics reading={reading} records={records} decision={decision} />}
      {page === 'overview' && <><div className="tracking-grid">{map(false)}<ShipmentDetails {...data} onPolicy={() => navigate('wallet')} /></div><div className="analytics-grid"><TelemetryChart records={records} online={reading.online} /><Alerts alerts={alerts} navigate={navigate} compact /></div><DecisionPanel decision={decision} policy={policy} /></>}
      {page === 'tracking' && <><div className="tracking-grid">{map(true)}<ShipmentDetails {...data} onPolicy={() => navigate('wallet')} /></div><div className="tracking-note"><Icon name="pin" size={20} /><p>The truck represents the ESP32 attached to your cargo. Only recorded GPS fixes create a route; a line between fixes does not imply a road journey or an estimated arrival.</p></div></>}
      {page === 'telemetry' && <><TelemetryChart records={records} online={reading.online} /><PacketTable records={records} /><DecisionPanel decision={decision} policy={policy} /></>}
      {page === 'alerts' && <Alerts alerts={alerts} navigate={navigate} />}
      <section hidden={page !== 'wallet'} aria-label="Policy and wallet workspace"><WalletPanel policy={policy} browserWallet={browserWallet} events={data.events} eventsAvailable={data.eventsAvailable} /></section>
      {page === 'client' && <ClientPortal policy={policy} browserWallet={browserWallet} reading={reading} onTracking={() => navigate('tracking')} onPolicy={() => navigate('wallet')} />}
      {page === 'system' && <SystemReadiness data={data} wallet={browserWallet.wallet} />}
      {page === 'clients' && <Suspense fallback={<div className="panel" role="status">Loading client management…</div>}><AdminClients /></Suspense>}
      <footer className="workspace-footer"><span><Icon name="shield" size={15} />Signed device evidence · Verifiable policy decisions</span><span>De-Insure / Local prototype</span></footer></main></div></div>;
}
