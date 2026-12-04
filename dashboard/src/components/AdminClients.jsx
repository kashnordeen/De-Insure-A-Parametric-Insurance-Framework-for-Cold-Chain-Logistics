import { useEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { accessRequest } from '../accessApi.js';
import '../client/client.css';

const localDate = seconds => { const date = new Date(seconds * 1000); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const initialForm = device => ({ name: '', username: '', shipment_ref: '', device_id: device || '', starts_at: localDate(Date.now() / 1000), ends_at: localDate(Date.now() / 1000 + 7 * 86400), min_temp: 2, max_temp: 8, assign_current_policy: false });

export default function AdminClients() {
  const [context, setContext] = useState({ clients: [], devices: [], policy_available: false });
  const [form, setForm] = useState(() => initialForm());
  const [editing, setEditing] = useState(null);
  const [issued, setIssued] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  const lock = useRef(false), epoch = useRef(0);
  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    accessRequest('/api/admin/clients', undefined, controller.signal).then(result => {
      if (!current) return;
      setContext(result);
      setForm(previous => previous.device_id ? previous : { ...previous, device_id: result.devices?.[0] || '' });
    }).catch(failure => { if (current) setError(failure.message); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; controller.abort(); };
  }, [reload]);
  useEffect(() => () => { ++epoch.current; }, []);
  const act = async (path, body) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setMessage(''); setIssued(null);
    const version = epoch.current;
    try {
      const result = await accessRequest(path, body);
      if (version !== epoch.current) return;
      if (result.password) setIssued({ username: result.client.username, password: result.password });
      setMessage(result.password ? 'Login details are ready. Share them privately with this client.' : 'Client access updated. Existing client sessions have been ended.');
      setEditing(null); setForm(initialForm(context.devices[0])); setReload(value => value + 1);
    } catch (failure) { if (version === epoch.current) setError(failure.message); }
    finally { lock.current = false; if (version === epoch.current) setBusy(false); }
  };
  const submit = event => {
    event.preventDefault();
    const body = { ...form, starts_at: new Date(form.starts_at).getTime() / 1000, ends_at: new Date(form.ends_at).getTime() / 1000, min_temp: Number(form.min_temp), max_temp: Number(form.max_temp) };
    if (editing) body.action = 'assign';
    void act(editing ? `/api/admin/clients/${editing}` : '/api/admin/clients', body);
  };
  const edit = client => {
    setEditing(client.id); setIssued(null); setMessage(''); setError('');
    setForm({ name: client.name, username: client.username, shipment_ref: client.shipment_ref, device_id: client.device_id, starts_at: localDate(client.starts_at), ends_at: localDate(client.ends_at), min_temp: client.min_temp, max_temp: client.max_temp, assign_current_policy: false });
    document.getElementById('ac-name')?.focus();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`Client login: ${window.location.origin}/#/client-login\nUsername: ${issued.username}\nPassword: ${issued.password}`);
      setMessage('Login details copied. Share them privately with the assigned client.');
    } catch { setError('Copy is unavailable here. Select the displayed login details and copy them manually.'); }
  };
  const field = (name, value) => setForm(previous => ({ ...previous, [name]: value }));
  return <div className="ac-page"><div className="ac-intro"><div><h2>Client access, connected to cargo.</h2><p>Create a client login and assign the device, shipment window and policy they may see.</p></div><span className="status neutral">{context.clients.length} client accounts</span></div>
    {error && <p className="notice error" role="alert">{error}</p>}{message && <p className="notice" role="status">{message}</p>}
    {issued && <section className="ac-issued" aria-label="New client login details"><div><Icon name="shield" size={24} /><h3>Client login details</h3></div><p>The password is shown only now. It cannot be retrieved later; reset it to issue a new one.</p><dl><div><dt>Username</dt><dd>{issued.username}</dd></div><div><dt>Password</dt><dd className="ac-password-value">{issued.password}</dd></div></dl><button className="button secondary" onClick={copy}>Copy login details</button><button className="button secondary" onClick={() => setIssued(null)}>Hide details</button></section>}
    <div className="ac-layout"><section className="panel ac-form-panel"><h2>{editing ? 'Edit shipment assignment' : 'Create client access'}</h2><form onSubmit={submit} aria-busy={busy}>
      <label htmlFor="ac-name">Client name</label><input id="ac-name" value={form.name} onChange={event => field('name', event.target.value)} required maxLength={80} disabled={busy} placeholder="Client or company name" />
      <label htmlFor="ac-username">Client username</label><input id="ac-username" value={form.username} onChange={event => field('username', event.target.value)} required minLength={3} maxLength={48} pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,47}" autoComplete="off" disabled={busy || !!editing} placeholder="e.g. cargo.client" />
      <label htmlFor="ac-shipment">Shipment reference</label><input id="ac-shipment" value={form.shipment_ref} onChange={event => field('shipment_ref', event.target.value)} required maxLength={80} disabled={busy} placeholder="Your shipment reference" />
      <label htmlFor="ac-device">Cargo device ID</label><input id="ac-device" list="ac-devices" value={form.device_id} onChange={event => field('device_id', event.target.value)} required maxLength={96} disabled={busy} placeholder="Registered ESP32 device ID" /><datalist id="ac-devices">{context.devices.map(device => <option key={device} value={device} />)}</datalist>
      <div className="ac-field-pair"><div><label htmlFor="ac-start">Shipment starts</label><input id="ac-start" type="datetime-local" value={form.starts_at} onChange={event => field('starts_at', event.target.value)} required disabled={busy} /></div><div><label htmlFor="ac-end">Shipment ends</label><input id="ac-end" type="datetime-local" value={form.ends_at} onChange={event => field('ends_at', event.target.value)} required disabled={busy} /></div></div>
      <div className="ac-field-pair"><div><label htmlFor="ac-min">Target minimum (°C)</label><input id="ac-min" type="number" min="-50" max="80" step="0.1" value={form.min_temp} onChange={event => field('min_temp', event.target.value)} required disabled={busy} /></div><div><label htmlFor="ac-max">Target maximum (°C)</label><input id="ac-max" type="number" min="-50" max="80" step="0.1" value={form.max_temp} onChange={event => field('max_temp', event.target.value)} required disabled={busy} /></div></div>
      <label className="ac-policy-choice"><input type="checkbox" checked={form.assign_current_policy} onChange={event => field('assign_current_policy', event.target.checked)} disabled={busy || !context.policy_available} /><span>Link the current verified policy journey<small>{context.policy_available ? 'Only this policy and journey will be visible to the client.' : 'Available after the configured policy is verified.'}</small></span></label>
      {editing && <p className="ac-help">Select the policy option to link the current journey. Leaving it unchecked removes the policy link.</p>}
      <div className="ac-form-actions"><button className="button" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save assignment' : 'Create client & issue password'}</button>{editing && <button type="button" className="button secondary" onClick={() => { setEditing(null); setForm(initialForm(context.devices[0])); }}>Cancel editing</button>}</div><p className="ac-help">Clients can view only this device’s readings within the assigned shipment dates. This does not grant a blockchain signing role.</p>
    </form></section><section className="panel ac-list"><div className="panel-heading"><h2>Assigned clients</h2><button className="button secondary" onClick={() => setReload(value => value + 1)} disabled={busy || loading}>Refresh</button></div>{loading ? <p role="status" className="ac-list-empty">Loading client accounts…</p> : !context.clients.length ? <div className="ac-list-empty"><Icon name="user" size={40} /><h3>Your first client starts here.</h3><p>Create access, copy the login details and share them privately with your client.</p></div> : context.clients.map(client => <article className="ac-client-row" key={client.id}><div className="ac-client-heading"><div><h3>{client.name}</h3><span>{client.username}</span></div><span className={`status ${client.enabled ? 'positive' : 'neutral'}`}>{client.enabled ? 'Enabled' : 'Disabled'}</span></div><p>{client.shipment_ref}<small>{client.device_id}</small></p><span className="ac-policy-label">{client.deployment_id ? 'Policy journey assigned' : 'Policy not assigned'}</span><div className="ac-row-actions"><button className="button secondary" disabled={busy} onClick={() => edit(client)}>Edit assignment</button><button className="button secondary" disabled={busy} onClick={() => act(`/api/admin/clients/${client.id}`, { action: 'reset_password' })}>Reset password</button><button className="button secondary" disabled={busy} onClick={() => act(`/api/admin/clients/${client.id}`, { action: client.enabled ? 'disable' : 'enable' })}>{client.enabled ? 'Disable access' : 'Enable access'}</button></div></article>)}</section></div>
  </div>;
}
