import { useEffect, useState } from 'react';
import useLiveData from './useLiveData.js';
import useBrowserWallet from './useBrowserWallet.js';
import { telemetrySourceLabel } from './telemetry.js';
import TelemetryChart from './components/TelemetryChart.jsx';
import PacketTable from './components/PacketTable.jsx';
import WalletPanel, { shortAddress } from './components/WalletPanel.jsx';
const navigation = [['overview', 'Overview'], ['telemetry', 'Telemetry'], ['wallet', 'Policy & wallet'], ['system', 'System readiness']];
const metric = (value, suffix = '') => typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(1)}${suffix}` : 'â€”';
const readable = status => String(status || 'Awaiting data').replaceAll('_', ' ').toLowerCase();
function SignalFlow({
  reading,
  health,
  decision,
  policy
}) {
  const stages = [['Device', reading.online ? 'Signed & online' : 'Awaiting device', reading.online], ['Transport', telemetrySourceLabel(health.telemetry_source), health.transport_status === 'CONNECTED'], ['Validation', reading.online ? 'Signature verified' : 'No fresh evidence', reading.online], ['Risk checks', Number.isFinite(decision.risk_probability) ? 'Model & thermal rule' : 'Awaiting readings', Number.isFinite(decision.risk_probability)], ['Policy', policy.connected ? policy.state : 'Chain offline', policy.connected]];
  return <section className="panel signal-panel"><div className="panel-heading"><div><span className="eyebrow">From sensor to settlement</span><h2>A traceable chain of trust.</h2></div><span className="status neutral">End-to-end pipeline</span></div>
    <ol className="signal-flow">{stages.map(([label, detail, available], index) => <li key={label} className={available ? 'available' : ''}><span className="signal-number">0{index + 1}</span><strong>{label}</strong><small>{detail}</small></li>)}</ol></section>;
}
function GpsTrace({
  records,
  reading
}) {
  const points = records.filter(row => Number.isFinite(row.lat) && Number.isFinite(row.lng)).slice(-100);
  const latitudes = points.map(row => row.lat),
    longitudes = points.map(row => row.lng);
  const lowLat = Math.min(...latitudes),
    lowLng = Math.min(...longitudes);
  const latRange = Math.max(...latitudes) - lowLat || 0.001,
    lngRange = Math.max(...longitudes) - lowLng || 0.001;
  const trace = points.map(row => `${30 + (row.lng - lowLng) / lngRange * 340},${140 - (row.lat - lowLat) / latRange * 110}`).join(' ');
  return <section className="panel gps-panel"><div className="panel-heading"><div><span className="eyebrow">Location integrity</span><h2>GPS trace</h2></div><span className={`status ${reading.lat !== null ? 'positive' : 'neutral'}`}>{reading.lat !== null ? 'Fix available' : 'No fix'}</span></div>
    <div className="gps-grid">{points.length ? <svg viewBox="0 0 400 170" role="img" aria-label="Relative trace of recorded GPS fixes; not a geographic basemap"><polyline points={trace} fill="none" stroke="currentColor" strokeWidth="3" /></svg> : <div className="gps-empty"><span className="location-ring" aria-hidden="true" /><strong>Waiting for a satellite fix</strong><small>A clear sky view helps the GPS receiver acquire a location.</small></div>}</div>
    <div className="panel-foot"><span>{points.length ? 'Relative trace Â· recorded fixes only' : 'No location is fabricated.'}</span><span className="mono">{reading.lat !== null ? `${reading.lat.toFixed(5)}, ${reading.lng.toFixed(5)}` : 'GPS unavailable'}</span></div></section>;
}
export default function App() {
  const [page, setPage] = useState('overview');
  const [clock, setClock] = useState(new Date());
  const [oledChecked, setOledChecked] = useState(false);
  const [copied, setCopied] = useState(false);
  const data = useLiveData();
  const browserWallet = useBrowserWallet();
  const {
    reading,
    health,
    policy,
    decision,
    records,
    apiOnline
  } = data;
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const title = {
    overview: 'Every degree matters.',
    telemetry: 'Evidence you can inspect.',
    wallet: 'Protection, made transparent.',
    system: 'Ready for the real world.'
  }[page];
  const risk = reading.online && typeof decision.risk_probability === 'number' && Number.isFinite(decision.risk_probability) ? decision.risk_probability : null;
  const checks = [['Telemetry API', apiOnline, 'The local service answers health checks.'], ['Physical device', reading.online, 'A recent packet passed signature, identity, timestamp, and replay checks.'], ['Temperature & humidity', reading.temp !== null && reading.hum !== null, 'Both sensors supplied valid measurements.'], ['Local policy', policy.connected && policy.deployment_verified, 'Current-chain deployment receipt and participants are verified.'], ['Browser wallet', browserWallet.wallet?.chainId === 31337, 'The wallet is connected to the local test chain.'], ['OLED display', oledChecked, 'Manual check: solder the detached display and verify it on the powered board.']];
  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText('.\\start_deinsure.bat --demo-chain --serial-port COM4');
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return <div className="app-shell"><a className="skip-link" href="#main-content">Skip to content</a>
    <aside className="sidebar"><a className="brand" href="#" onClick={event => {
        event.preventDefault();
        setPage('overview');
      }} aria-label="De-Insure overview"><span className="brand-symbol" aria-hidden="true">d<span>.</span></span><span>de-insure<span className="brand-subtitle">Cold chain. Clear evidence.</span></span></a>
      <div className="workspace-label"><span className="workspace-square">DI</span><div>Project workspace<small>Local demonstration</small></div><span className="workspace-chevron" aria-hidden="true">âŒ„</span></div>
      <span className="nav-heading">Workspace</span><nav aria-label="Main navigation">{navigation.map(([key, label], index) => <button key={key} className={`nav-item ${page === key ? 'active' : ''}`} aria-current={page === key ? 'page' : undefined} onClick={() => setPage(key)}><span className="nav-index">0{index + 1}</span>{label}<span className="nav-arrow" aria-hidden="true">â†—</span></button>)}</nav>
      <div className="sidebar-note"><span className="tiny-label">BUILT ON EVIDENCE</span><h2>A safer journey.<br />An accountable outcome.</h2><div className="sidebar-track" aria-hidden="true"><i /><i /><i /><i /><i /></div><p>Signed observations. Clear policy rules. Verifiable settlement.</p></div>
      <div className="sidebar-footer"><span className={`connection-dot ${apiOnline ? 'online' : ''}`} /><div>{apiOnline === null ? 'Connecting services' : apiOnline ? 'Services responding' : 'Service unavailable'}<small>Loopback workspace</small></div><span className="version-tag">v1.0</span></div></aside>
    <div className="workspace"><header className="topbar"><div className="breadcrumb">Workspace<span>/</span><strong>{navigation.find(([key]) => key === page)?.[1]}</strong></div><div className="topbar-right"><span className="clock mono">{clock.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit'
            })}</span><span className="top-divider" /><button className="wallet-top" onClick={() => setPage('wallet')}><span className={`connection-dot ${browserWallet.wallet ? 'online' : ''}`} />{browserWallet.wallet ? shortAddress(browserWallet.wallet.address) : 'Connect wallet'}<span aria-hidden="true">â†—</span></button></div></header>
      <main id="main-content" tabIndex="-1"><div className="page-heading"><div><div className="eyebrow"><span className={`connection-dot ${reading.online ? 'online' : ''}`} />Cold-chain operations</div><h1>{title}</h1><p>{page === 'overview' ? 'A live view of your shipment, from the first reading to the final outcome.' : page === 'telemetry' ? 'Inspect real sensor records and the signatures that protect their integrity.' : page === 'wallet' ? 'Review the policy, connect a signer, and follow each confirmed transaction.' : 'Check every connection before your live demonstration.'}</p></div><div className="heading-meta"><span className={`status ${reading.online ? 'positive' : 'neutral'}`}>{reading.online ? 'Device live' : 'Device offline'}</span><span>{telemetrySourceLabel(health.telemetry_source)}<small>{reading.device_id || 'No device identified'}</small></span></div></div>
      {apiOnline === false && <div className="notice warning" role="status"><strong>The telemetry API is unavailable.</strong><span>Start the local launcher. Readings and decisions remain unavailable until the service responds.</span></div>}
      {['overview', 'telemetry'].includes(page) && <><div className="metric-strip">{[['Temperature', metric(reading.temp, 'Â°C'), reading.temp === null ? 'Sensor unavailable' : reading.temp > 15 ? 'Above thermal trigger' : reading.temp >= 2 && reading.temp <= 8 ? 'Within 2â€“8Â°C target' : 'Outside 2â€“8Â°C target', reading.temp > 15], ['Relative humidity', metric(reading.hum, '%'), reading.hum === null ? 'Sensor unavailable' : 'Validated sensor reading', false], ['Battery', metric(reading.battery, '%'), reading.battery === null ? 'Measurement unavailable' : 'Voltage-based estimate', false], ['Model risk estimate', risk === null ? 'â€”' : `${(risk * 100).toFixed(1)}%`, risk === null ? 'Awaiting fresh observations' : 'Synthetic-data model Â· uncalibrated', risk !== null && risk > 0.5]].map(([label, value, detail, warning]) => <section key={label} className="metric-block"><span>{label}</span><strong className={warning ? 'danger-text' : ''}>{value}</strong><small><i className={warning ? 'warm' : ''} />{detail}</small></section>)}</div>
      <div className="overview-grid"><TelemetryChart records={records} online={reading.online} /><section className="panel protection-card"><div className="protection-heading"><span className="eyebrow">Policy overview</span><span aria-hidden="true">â†—</span></div><div className="protection-graphic" aria-hidden="true"><div /><div /><div /><span>3</span><small>ORACLE CHECKS</small></div><h2>{policy.loading ? 'Checking the local policy…' : policy.connected ? policy.state === 'Settled' ? 'Claim settled.' : policy.state === 'Completed' ? 'Journey completed safely.' : 'Coverage with clear conditions.' : 'Ready when your policy is.'}</h2><p>Device integrity, model risk, and the thermal policy must approve the same evidence.</p><div className="coverage-row"><span>Configured coverage</span><strong>{policy.connected ? `${policy.coverage_eth} ETH` : 'â€”'}</strong></div><button className="button" onClick={() => setPage('wallet')}>View policy & wallet<span aria-hidden="true">â†—</span></button><small>Local test funds only</small></section></div>
      {page === 'overview' && <><SignalFlow {...data} /><div className="lower-grid"><GpsTrace records={records} reading={reading} /><section className="panel decision-panel"><div className="panel-heading"><div><span className="eyebrow">Decision transparency</span><h2>Every check has a reason.</h2></div></div><span className="decision-status">{readable(decision.status)}</span><div className="decision-list">{(decision.node_evaluations || []).map(node => <div key={node.node_id}><span className={`check-token ${node.vote ? 'positive' : ''}`}>{node.vote ? 'âœ“' : 'â€”'}</span><span><strong>{node.node_id?.replace('ORACLE_', 'Oracle ')}</strong><small>{node.reason}</small></span><span className={`status ${node.vote ? 'positive' : 'neutral'}`}>{node.vote ? 'Approved' : 'Not approved'}</span></div>)}</div>{!decision.node_evaluations?.length && <p className="subtle">Fresh, validated temperature and humidity are needed before risk checks run.</p>}<p className="subtle">A model estimate is not a measured shelf life or a field-validated spoilage result.</p></section></div></>}
      <PacketTable records={records} /></>}
      <section hidden={page !== 'wallet'} aria-label="Policy and wallet workspace"><WalletPanel policy={policy} browserWallet={browserWallet} events={data.events} eventsAvailable={data.eventsAvailable} /></section>
      {page === 'system' && <><div className="readiness-banner"><div><span className="eyebrow">Pre-demo check</span><h2>{checks.filter(([, okay]) => okay).length} of {checks.length} checks ready.</h2><p>Readiness reflects current connections and your manual OLED check.</p></div><div className="readiness-count">{checks.filter(([, okay]) => okay).length}<span>/{checks.length}</span></div></div><section className="panel checklist">{checks.map(([label, okay, detail]) => <div key={label}><span className={`check-token ${okay ? 'positive' : ''}`}>{okay ? 'âœ“' : 'â€”'}</span><span><strong>{label}</strong><small>{detail}</small></span><span className={`status ${okay ? 'positive' : 'neutral'}`}>{okay ? 'Ready' : 'Needs attention'}</span></div>)}</section>
        <label className="manual-check"><input type="checkbox" checked={oledChecked} onChange={event => setOledChecked(event.target.checked)} />I have soldered the OLED and verified the display on the actual board.</label><div className="lower-grid"><section className="panel setup-panel"><span className="eyebrow">A reliable local path</span><h2>Start with signed USB.</h2><p>USB uses the same validation and settlement gates without depending on cloud access. Close other serial monitors first. Use the actual detected COM port.</p><code className="command">.\start_deinsure.bat --demo-chain --serial-port COM4</code><button className="button secondary" onClick={copyCommand}>{copied ? 'Command copied' : 'Copy startup command'}</button><p className="subtle">The provisioned firmware still needs Wi-Fi for clock synchronization after boot.</p></section><section className="panel setup-panel"><span className="eyebrow">Cloud connection</span><h2>{health.telemetry_source === 'aws_iot' && health.transport_status === 'CONNECTED' ? 'AWS transport connected.' : 'Explicit account configuration.'}</h2><p>Provision a separate publisher identity for the board and subscriber identity for the backend. Supply the new endpoint and certificate directory locally.</p><span className="status neutral">{readable(health.transport_status)}</span><p className="subtle">Battery wiring/calibration and GPS reception still need physical verification. An OLED check does not verify those sensors.</p></section></div><SignalFlow {...data} /></>}
      <footer className="workspace-footer"><span><strong>de-insure</strong> Â· Cold-chain insurance prototype</span><span>Signed evidence. Visible decisions. Local test settlement.</span></footer>
      </main></div></div>;
}
