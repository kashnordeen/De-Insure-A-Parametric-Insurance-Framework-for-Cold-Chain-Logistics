import { useState } from 'react';
import { downloadCsv } from '../telemetry.js';
const value = (number, unit = '') => typeof number === 'number' && Number.isFinite(number) ? `${number.toFixed(1)}${unit}` : 'Unavailable';
export default function PacketTable({
  records
}) {
  const [filter, setFilter] = useState('all');
  const rows = [...records].reverse().filter(row => filter === 'all' || (filter === 'spike' ? row.temp > 15 : row.temp === null || row.hum === null));
  const exportRows = () => downloadCsv(rows.map(row => ({
    ...row,
    time: new Date(row.timestamp * 1000).toLocaleTimeString(),
    date: new Date(row.timestamp * 1000).toLocaleDateString(),
    status: row.temp === null ? 'Sensor unavailable' : row.temp > 15 ? 'Thermal spike' : 'Monitoring'
  })));
  return <section className="panel"><div className="panel-heading"><div><span className="eyebrow">Verified evidence</span><h2>Signed packet history</h2></div>
    <div className="inline-controls"><label className="sr-only" htmlFor="packet-filter">Filter packets</label><select id="packet-filter" value={filter} onChange={event => setFilter(event.target.value)}>
      <option value="all">All readings</option><option value="spike">Thermal spikes</option><option value="missing">Sensor unavailable</option></select>
      <button className="button secondary" onClick={exportRows} disabled={!rows.length}>Export CSV</button></div></div>
    <div className="table-scroll" tabIndex="0" aria-label="Scrollable signed packet history"><table><thead><tr><th>Captured</th><th>Device / sequence</th><th>Temperature</th><th>Humidity</th><th>Battery</th><th>Evidence</th></tr></thead>
      <tbody>{rows.slice(0, 100).map(row => <tr key={`${row.device_id}:${row.nonce}:${row.timestamp}`}><td>{new Date(row.timestamp * 1000).toLocaleString()}</td><td><span className="mono">{row.device_id}</span><small>Sequence {row.seq}</small></td>
        <td><span className={row.temp > 15 ? 'danger-text' : ''}>{value(row.temp, '°C')}</span></td><td>{value(row.hum, '%')}</td><td>{value(row.battery, '%')}</td><td><span className="status positive">Signature verified</span></td></tr>)}
      {!rows.length && <tr><td colSpan="6" className="empty-cell">No matching signed records. Sensor packets appear after the device has connected and synchronized its clock.</td></tr>}</tbody></table></div>
    <div className="panel-foot"><span>Historical records are not proof the device is currently online.</span><span>{Math.min(rows.length, 100)} records shown</span></div></section>;
}
