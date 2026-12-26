'use client'
import { assessmentDate, formatMeasurement, measurementValue } from '@/lib/longitudinal.mjs'
import { metricPlot } from '@/lib/trendChart.mjs'

const metrics = [
  { key: 'volume_cm3', label: 'Volume', unit: 'cm³', color: '#0F766E' },
  { key: 'surface_area_cm2', label: 'Surface area', unit: 'cm²', color: '#0284C7' },
  { key: 'max_depth_mm', label: 'Maximum depth', unit: 'mm', color: '#7C3AED' },
]
const dateLabel = value => value == null || !Number.isFinite(new Date(value).getTime())
  ? 'Date unavailable'
  : new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export function MetricTrendCharts({ scans, onSelectScan, selectedScanId }) {
  return <>
    <div className="trend-metric-grid">
      {metrics.map(metric => <MetricTrendChart key={metric.key} scans={scans} metric={metric.key}
        onSelectScan={onSelectScan} selectedScanId={selectedScanId} />)}
    </div>
    <p className="helper">Each chart has its own measurement scale; dates align across charts. Physical measurements are shown only for calibrated scans.</p>
    {scans.length < 2 && <p className="helper">A second completed scan is needed to show a trend.</p>}
  </>
}

function MetricTrendChart({ scans, metric, onSelectScan, selectedScanId }) {
  const { label, unit, color } = metrics.find(item => item.key === metric) || metrics[0]
  const plot = metricPlot(scans, metric)
  const hasValue = plot.points.some(point => point.y !== null)
  const selectedIndex = scans.findIndex(scan => scan.id === selectedScanId)
  const selectedScan = selectedIndex >= 0 ? scans[selectedIndex] : null
  return <div className="trend-chart" role="group" aria-label={`${label} progression by actual scan date`}>
    {hasValue ? <figure className="metric-plot">
      <figcaption>{label} ({unit})</figcaption>
      <svg viewBox="0 0 420 190" role="img" aria-label={`${label} (${unit}) by assessment date`}>
        {[0, .5, 1].map(fraction => <g key={fraction}>
          <line x1="52" x2="370" y1={136 - fraction * 112} y2={136 - fraction * 112} stroke="#E2E8F0" />
          <text x="44" y={140 - fraction * 112} textAnchor="end" fontSize="12" fill="#64748B">
            {Number((plot.maximum * fraction).toPrecision(3))}
          </text>
        </g>)}
        {plot.points.map((point, index) => point.y !== null && <g key={scans[index].id}>
          {index > 0 && plot.points[index - 1].y !== null && <line
            x1={plot.points[index - 1].x} y1={plot.points[index - 1].y}
            x2={point.x} y2={point.y} stroke={color} strokeWidth="2"
          />}
          <circle
            cx={point.x} cy={point.y} r={selectedScanId === scans[index].id ? 7 : 5}
            fill={selectedScanId === scans[index].id ? color : 'white'}
            stroke={color} strokeWidth="2"
            style={{ pointerEvents: 'none' }}
          />
          <circle
            cx={point.x} cy={point.y} r={22}
            fill="transparent" role="button" tabIndex="0"
            aria-label={`Open ${dateLabel(point.date)} scan details: ${formatMeasurement(measurementValue(scans[index], metric), unit)}`}
            onClick={() => onSelectScan?.(scans[index].id)}
            onKeyDown={event => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onSelectScan?.(scans[index].id)
              }
            }}
          >
            <title>{`${dateLabel(point.date)}: ${formatMeasurement(measurementValue(scans[index], metric), unit)} · Select for scan details`}</title>
          </circle>
        </g>)}
        {plot.first !== null && <text x="52" y="168" textAnchor="start" fontSize="12" fill="#64748B">{dateLabel(plot.first)}</text>}
        {plot.last !== null && plot.last !== plot.first && <text x="370" y="168" textAnchor="end" fontSize="12" fill="#64748B">{dateLabel(plot.last)}</text>}
      </svg>
      <div className="trend-selected-readout" aria-live="polite">
        {selectedScan ? (
          <>
            <strong>Scan {selectedIndex + 1} · {dateLabel(assessmentDate(selectedScan))}</strong>
            <span>{label}: <strong>{formatMeasurement(measurementValue(selectedScan, metric), unit)}</strong></span>
          </>
        ) : (
          <span>Tap any point on the chart to inspect that visit&apos;s exact {label.toLowerCase()}.</span>
        )}
      </div>
    </figure> : <p className="empty" role="status">No calibrated {label.toLowerCase()} measurements are available for this wound.</p>}
    <details className="trend-values"><summary>View exact values</summary>
      <div className="table-wrap"><table className="table">
        <caption>{label} by scan. Unavailable values indicate that a calibrated measurement was missing.</caption>
        <thead><tr><th scope="col">Scan</th><th scope="col">Scan date (UTC)</th><th scope="col">{label} ({unit})</th></tr></thead>
        <tbody>{scans.map((scan, index) => <tr key={scan.id}>
          <th scope="row">Scan {index + 1}</th><td>{dateLabel(assessmentDate(scan))}</td>
          <td>{formatMeasurement(measurementValue(scan, metric), unit)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>
  </div>
}
