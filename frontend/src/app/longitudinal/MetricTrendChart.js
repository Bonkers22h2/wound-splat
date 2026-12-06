'use client'
import { assessmentDate, formatMeasurement, measurementValue } from '@/lib/longitudinal.mjs'
import { metricPlot } from '@/lib/trendChart.mjs'

const series = [['volume_cm3', 'Volume', 'cm³', '#0284C7'], ['max_depth_mm', 'Max depth', 'mm', '#0F766E']]
const dateLabel = value => value == null || !Number.isFinite(new Date(value).getTime()) ? 'Date unavailable' : new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })

export default function MetricTrendChart({ scans }) {
  const latest = scans.at(-1)
  return <div className="trend-chart" role="group" aria-label="Actual calibrated volume and depth across dated visits">
    <div className="trend-summary">{series.map(([key, title, unit, color]) => <div key={key}><i className="trend-dot" style={{ background: color }} /><span>{title}</span><strong>{formatMeasurement(measurementValue(latest, key), unit)}</strong></div>)}</div>
    {scans.length < 2 && <p className="helper">A second completed scan is needed to show a trend.</p>}
    {series.map(([key, title, unit, color]) => {
      const plot = metricPlot(scans, key)
      return <figure className="metric-plot" key={key}>
        <figcaption>{title} ({unit})</figcaption>
        <svg viewBox="0 0 420 170" role="img" aria-label={`${title} (${unit}) by assessment date`}>
          {[0, .5, 1].map(fraction => <g key={fraction}>
            <line x1="50" x2="370" y1={130 - fraction * 110} y2={130 - fraction * 110} stroke="#CBD5E1" />
            <text x="43" y={134 - fraction * 110} textAnchor="end" fontSize="12" fill="#475569">{Number((plot.maximum * fraction).toPrecision(3))}</text>
          </g>)}
          {plot.points.map((point, i) => point.y !== null && <g key={scans[i].id}>
            {i > 0 && plot.points[i - 1].y !== null && <line x1={plot.points[i - 1].x} y1={plot.points[i - 1].y} x2={point.x} y2={point.y} stroke={color} strokeWidth="2" />}
            <circle cx={point.x} cy={point.y} r="4" fill="white" stroke={color} strokeWidth="2"><title>{`Visit ${i + 1} · ${dateLabel(point.date)}: ${point.value} ${unit}`}</title></circle>
          </g>)}
          {plot.first !== null && <text x={plot.first === plot.last ? 210 : 50} y="158" textAnchor={plot.first === plot.last ? 'middle' : 'start'} fontSize="12" fill="#475569">{dateLabel(plot.first)}</text>}
          {plot.last !== null && plot.last !== plot.first && <text x="370" y="158" textAnchor="end" fontSize="12" fill="#475569">{dateLabel(plot.last)}</text>}
        </svg>
        {!plot.points.some(p => p.y !== null) && <p className="helper">No dated, calibrated measurements available.</p>}
      </figure>
    })}
    <p className="helper">Separate unit scales · Assessment dates (UTC), spaced by elapsed time. Missing or uncalibrated values leave gaps.</p>
    <details className="trend-values"><summary>View exact trend values</summary><div className="table-wrap"><table className="table"><caption>Saved measurements by visit</caption><thead><tr><th>Visit</th><th>Date (UTC)</th><th>Volume (cm³)</th><th>Depth (mm)</th></tr></thead><tbody>
      {scans.map((scan, i) => <tr key={scan.id}><th scope="row">{i + 1}</th><td>{dateLabel(assessmentDate(scan))}</td>{series.map(([key, , unit]) => <td key={key}>{formatMeasurement(measurementValue(scan, key), unit)}</td>)}</tr>)}
    </tbody></table></div></details>
  </div>
}
