import { useState } from 'react';
export default function TelemetryChart({
  records,
  online
}) {
  const [metric, setMetric] = useState('temp');
  const [selected, setSelected] = useState(null);
  const now = Date.now() / 1000;
  const rows = records.filter(row => Number.isFinite(row.timestamp) && row.timestamp >= now - 900 && row.timestamp <= now + 60);
  const values = rows.map(row => row[metric]).filter(value => typeof value === 'number' && Number.isFinite(value));
  const min = metric === 'temp' ? Math.min(0, ...values) : 0;
  const max = metric === 'temp' ? Math.max(20, ...values) + 4 : 100;
  const points = rows.map((row, index) => ({
    ...row,
    x: 58 + index / Math.max(rows.length - 1, 1) * 698,
    y: typeof row[metric] === 'number' && Number.isFinite(row[metric]) ? 242 - (row[metric] - min) / (max - min) * 204 : null
  }));
  let resume = true;
  const path = points.map(point => {
    if (point.y === null) {
      resume = true;
      return '';
    }
    const command = `${resume ? 'M' : 'L'}${point.x.toFixed(2)},${point.y.toFixed(2)}`;
    resume = false;
    return command;
  }).join(' ');
  const focus = points[selected] || points.at(-1);
  const unit = metric === 'temp' ? '°C' : '%';
  return <section className="panel chart-panel" aria-labelledby="chart-title">
    <div className="panel-heading"><div><span className="eyebrow">Sensor intelligence</span><h2 id="chart-title">The condition of your cargo.</h2></div>
      <div className="segmented" aria-label="Chart metric">{[['temp', 'Temperature'], ['hum', 'Humidity']].map(([key, label]) => <button key={key} aria-pressed={metric === key} onClick={() => {
          setMetric(key);
          setSelected(null);
        }}>{label}</button>)}</div></div>
    <div className="chart-summary"><strong>{focus?.y !== null && Number.isFinite(focus?.[metric]) ? `${focus[metric].toFixed(1)}${unit}` : '—'}</strong>
      <span>{focus ? new Date(focus.timestamp * 1000).toLocaleTimeString() : 'Awaiting signed readings'}<small>{online ? 'Live device' : 'Device offline'} · Last 15 minutes</small></span>
      {metric === 'temp' && <span className="chart-legend"><i />Target 2–8°C</span>}</div>
    <div className="chart-surface">
      <svg viewBox="0 0 790 290" role="img" aria-label={`${metric === 'temp' ? 'Temperature' : 'Humidity'} over the last fifteen minutes. ${values.length} available readings.`}>
        {[0, 1, 2, 3, 4].map(index => {
          const y = 38 + index * 51;
          return <g key={index} className="chart-grid"><line x1="58" x2="756" y1={y} y2={y} /><text x="12" y={y + 4}>{(max - index * (max - min) / 4).toFixed(0)}{unit}</text></g>;
        })}
        {metric === 'temp' && <rect x="58" width="698" y={242 - (8 - min) / (max - min) * 204} height={6 / (max - min) * 204} className="target-zone" />}
        {path && <path d={path} className="chart-line" />}
        {points.map((point, index) => point.y === null ? null : <circle key={`${point.nonce}:${point.timestamp}`} cx={point.x} cy={point.y} r={selected === index ? 6 : 3.5} className="chart-point" tabIndex={index === points.length - 1 ? 0 : -1} role="button" aria-label={`${new Date(point.timestamp * 1000).toLocaleTimeString()}: ${point[metric]}${unit}`} onMouseEnter={() => setSelected(index)} onFocus={() => setSelected(index)} onClick={() => setSelected(index)} onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') setSelected(index);
        }} />)}
        <text x="58" y="277" className="axis-label">{rows.length ? new Date(rows[0].timestamp * 1000).toLocaleTimeString() : '15 min ago'}</text>
        <text x="756" y="277" textAnchor="end" className="axis-label">{rows.length ? new Date(rows.at(-1).timestamp * 1000).toLocaleTimeString() : 'Now'}</text>
      </svg>
      {!values.length && <div className="chart-empty"><span className="empty-wave" aria-hidden="true">∿</span><strong>A clear view starts with a reading.</strong><span>Connect the provisioned ESP32 to see verified sensor data here.</span></div>}
    </div>
    <div className="panel-foot"><span>Only validated readings are plotted. Gaps mean unavailable sensors.</span><span className="mono">{values.length} samples</span></div>
  </section>;
}
