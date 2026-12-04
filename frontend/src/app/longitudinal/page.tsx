'use client'

import { useMemo, useState } from 'react'
import Navbar from '../components/Navbar'
import { Icon } from '../components/Icons'
import {
  LONGITUDINAL_SCANS,
  type WoundMeasurements,
  type WoundScan,
} from '@/lib/longitudinalFixtures'

type ViewMode = 'side' | 'overlay'

interface MetricSpec {
  key: keyof WoundMeasurements
  label: string
  unit: string
  decimals: number
  primary: boolean
}

const METRICS: MetricSpec[] = [
  { key: 'surface_area_cm2', label: 'Surface Area', unit: 'cm²', decimals: 2, primary: true },
  { key: 'volume_cm3', label: 'Cavity Volume', unit: 'cm³', decimals: 2, primary: true },
  { key: 'max_depth_mm', label: 'Max Depth', unit: 'mm', decimals: 1, primary: true },
  { key: 'width_cm', label: 'Width', unit: 'cm', decimals: 2, primary: false },
  { key: 'height_cm', label: 'Height', unit: 'cm', decimals: 2, primary: false },
]

const TISSUES = [
  { key: 'granulation_percent', label: 'Granulation', color: '#10B981' },
  { key: 'fibrin_percent', label: 'Fibrin', color: '#D97706' },
  { key: 'callus_percent', label: 'Callus', color: '#2878A8' },
] as const

function computeDelta(base: number, current: number) {
  const diff = current - base
  const pct = base === 0 ? 0 : (diff / base) * 100
  return { diff, pct }
}

function formatSigned(value: number, decimals: number) {
  const prefix = value > 0 ? '+' : ''
  return `${prefix}${value.toFixed(decimals)}`
}

export default function LongitudinalPage() {
  const [scanAId, setScanAId] = useState('WS-001')
  const [scanBId, setScanBId] = useState('WS-003')
  const [viewMode, setViewMode] = useState<ViewMode>('side')
  const [overlay, setOverlay] = useState(50)
  const [showAllDimensions, setShowAllDimensions] = useState(false)
  const [exported, setExported] = useState(false)

  const scanA = LONGITUDINAL_SCANS.find(scan => scan.id === scanAId) ?? LONGITUDINAL_SCANS[0]
  const scanB = LONGITUDINAL_SCANS.find(scan => scan.id === scanBId) ?? LONGITUDINAL_SCANS[LONGITUDINAL_SCANS.length - 1]

  const caveatNotes = useMemo(() => {
    const issues: string[] = []
    for (const scan of [scanA, scanB]) {
      if (scan.calibrationStatus !== 'calibrated') {
        issues.push(`${scan.visitOffset} (${scan.date}) is uncalibrated`)
      } else if (scan.alignmentStatus !== 'aligned') {
        issues.push(`${scan.visitOffset} (${scan.date}) has an alignment caveat`)
      }
    }
    return [...new Set(issues)]
  }, [scanA, scanB])

  const hasCaveat = caveatNotes.length > 0
  const maxArea = useMemo(
    () => Math.max(...LONGITUDINAL_SCANS.map(s => s.measurements.surface_area_cm2)),
    [],
  )

  const areaDelta = computeDelta(scanA.measurements.surface_area_cm2, scanB.measurements.surface_area_cm2)
  const volumeDelta = computeDelta(scanA.measurements.volume_cm3, scanB.measurements.volume_cm3)
  const depthDelta = computeDelta(scanA.measurements.max_depth_mm, scanB.measurements.max_depth_mm)

  const trajectory = useMemo(() => {
    if (scanA.id === scanB.id) {
      return { label: 'Same visit selected', tone: 'neutral' as const, icon: 'activity' }
    }
    const reducedCount = [areaDelta.diff, volumeDelta.diff, depthDelta.diff].filter(d => d < 0).length
    const increasedCount = [areaDelta.diff, volumeDelta.diff, depthDelta.diff].filter(d => d > 0).length
    if (reducedCount === 3) {
      return { label: 'Decreasing in size', tone: 'positive' as const, icon: 'trendDown' }
    }
    if (increasedCount === 3) {
      return { label: 'Increasing in size', tone: 'negative' as const, icon: 'trendUp' }
    }
    return { label: 'Mixed changes', tone: 'neutral' as const, icon: 'activity' }
  }, [scanA.id, scanB.id, areaDelta.diff, volumeDelta.diff, depthDelta.diff])

  const visibleMetrics = showAllDimensions ? METRICS : METRICS.filter(m => m.primary)

  const handleExport = () => {
    const lines = [
      'Wound-Splat Longitudinal Comparison Summary (Clinical Decision Support)',
      'Patient: Maria Santos (PT-001) — Left plantar ulcer',
      `Baseline: ${scanA.visitOffset} (${scanA.date}) [${scanA.calibrationStatus}]`,
      `Comparison: ${scanB.visitOffset} (${scanB.date}) [${scanB.calibrationStatus}]`,
      '',
      'Geometric Changes:',
      ...METRICS.map(m => {
        const a = scanA.measurements[m.key]
        const b = scanB.measurements[m.key]
        const d = computeDelta(a, b)
        return `- ${m.label}: ${a.toFixed(m.decimals)} -> ${b.toFixed(m.decimals)} ${m.unit} (${formatSigned(d.diff, m.decimals)} ${m.unit}, ${formatSigned(d.pct, 1)}%)`
      }),
      '',
      `Caveats: ${hasCaveat ? caveatNotes.join('; ') : 'None (both scans calibrated & aligned)'}`,
      'Note: Automated measurements are decision support only and not a diagnosis.',
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `longitudinal-${scanA.id}-vs-${scanB.id}.txt`
    link.click()
    URL.revokeObjectURL(url)
    setExported(true)
    window.setTimeout(() => setExported(false), 2400)
  }

  return (
    <>
      <Navbar />
      <main className="page">
        <div className="page-container">
          <header className="page-header">
            <div>
              <div className="eyebrow">Longitudinal monitoring</div>
              <h1 className="page-title">Wound progress</h1>
              <p className="page-subtitle">
                Compare two visits to review geometric changes, depth trends, and tissue shifts.
              </p>
            </div>
            <div className="long-header-right">
              <div className="patient-chip">
                <span className="patient-avatar">MS</span>
                <div>
                  <strong>Maria Santos</strong>
                  <span>PT-001 · Left plantar ulcer</span>
                </div>
              </div>
              <button type="button" className="btn btn-secondary" onClick={handleExport}>
                <Icon name="download" size={15} />
                {exported ? 'Summary saved' : 'Export summary'}
              </button>
            </div>
          </header>

          {/* Compact visit comparison bar */}
          <section className="card long-selector-card" aria-label="Select visits to compare">
            <div className="long-visit-pills">
              <span className="long-strip-label">Recorded visits</span>
              <div className="visit-pill-row">
                {LONGITUDINAL_SCANS.map(scan => {
                  const isA = scan.id === scanAId
                  const isB = scan.id === scanBId
                  return (
                    <button
                      key={scan.id}
                      type="button"
                      className={`visit-pill ${isA || isB ? 'active' : ''}`}
                      onClick={() => {
                        if (scan.id !== scanAId) setScanBId(scan.id)
                      }}
                      title={`Set ${scan.visitOffset} (${scan.date}) as comparison visit`}
                    >
                      <span className={`calib-dot ${scan.calibrationStatus}`} aria-hidden="true" />
                      <strong>{scan.visitOffset}</strong>
                      <span className="visit-pill-date">{scan.date}</span>
                      {(isA || isB) && (
                        <span className="visit-pill-tag">
                          {isA && isB ? 'A & B' : isA ? 'Baseline' : 'Current'}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="long-pair-controls">
              <label className="long-select-field">
                <span>Baseline (A)</span>
                <select className="select" value={scanAId} onChange={e => setScanAId(e.target.value)}>
                  {LONGITUDINAL_SCANS.map(scan => (
                    <option key={scan.id} value={scan.id}>
                      {scan.visitOffset} · {scan.date} ({scan.label})
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                className="btn btn-secondary long-swap-btn"
                aria-label="Swap baseline and comparison visits"
                onClick={() => {
                  setScanAId(scanBId)
                  setScanBId(scanAId)
                }}
              >
                <Icon name="swap" size={16} />
              </button>

              <label className="long-select-field">
                <span>Comparison (B)</span>
                <select className="select" value={scanBId} onChange={e => setScanBId(e.target.value)}>
                  {LONGITUDINAL_SCANS.map(scan => (
                    <option key={scan.id} value={scan.id}>
                      {scan.visitOffset} · {scan.date} ({scan.label})
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          {/* Calm, concise calibration notice */}
          {hasCaveat && (
            <div className="long-caveat notice notice-warning" role="status">
              <Icon name="alert" size={17} />
              <div>
                <strong>Interpret changes with caution:</strong> {caveatNotes.join(' and ')}.
                Lighting, camera angle, or missing scale calibration can affect apparent size differences.
              </div>
            </div>
          )}

          {/* Priority KPI Strip — Most Important Metrics First */}
          <section className="grid-4 long-kpi-grid" aria-label="Key wound measurement changes">
            <KpiDeltaCard
              label="Surface area"
              current={`${scanB.measurements.surface_area_cm2.toFixed(2)} cm²`}
              baseline={`${scanA.measurements.surface_area_cm2.toFixed(2)} cm²`}
              diffText={`${formatSigned(areaDelta.diff, 2)} cm²`}
              pctText={`${formatSigned(areaDelta.pct, 1)}%`}
              diff={areaDelta.diff}
            />
            <KpiDeltaCard
              label="Cavity volume"
              current={`${scanB.measurements.volume_cm3.toFixed(2)} cm³`}
              baseline={`${scanA.measurements.volume_cm3.toFixed(2)} cm³`}
              diffText={`${formatSigned(volumeDelta.diff, 2)} cm³`}
              pctText={`${formatSigned(volumeDelta.pct, 1)}%`}
              diff={volumeDelta.diff}
            />
            <KpiDeltaCard
              label="Max depth"
              current={`${scanB.measurements.max_depth_mm.toFixed(1)} mm`}
              baseline={`${scanA.measurements.max_depth_mm.toFixed(1)} mm`}
              diffText={`${formatSigned(depthDelta.diff, 1)} mm`}
              pctText={`${formatSigned(depthDelta.pct, 1)}%`}
              diff={depthDelta.diff}
            />
            <div className="metric-card">
              <div className="metric-head">
                <span>Overall trend</span>
                <span className="metric-icon">
                  <Icon name={trajectory.icon} size={16} />
                </span>
              </div>
              <div className={`long-trend-verdict ${trajectory.tone}`}>
                {trajectory.label}
              </div>
              <div className="metric-meta">
                {scanA.visitOffset} → {scanB.visitOffset} · {hasCaveat ? 'Scale caveat' : 'Calibrated pair'}
              </div>
            </div>
          </section>

          {/* Streamlined Scan Comparison */}
          <section className="card long-stage-card" aria-label="Visual scan comparison">
            <div className="card-header">
              <div>
                <h2 className="card-title">Scan comparison</h2>
                <span className="card-subtitle">
                  Relative wound footprint scaled from measured surface area
                </span>
              </div>
              <div className="tabs" role="tablist" aria-label="Comparison view mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'side'}
                  className={`tab ${viewMode === 'side' ? 'active' : ''}`}
                  onClick={() => setViewMode('side')}
                >
                  Side-by-Side
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'overlay'}
                  className={`tab ${viewMode === 'overlay' ? 'active' : ''}`}
                  onClick={() => setViewMode('overlay')}
                >
                  Overlay Slider
                </button>
              </div>
            </div>

            {viewMode === 'side' ? (
              <div className="long-side-stage">
                {[
                  { tag: 'Baseline (A)', scan: scanA },
                  { tag: 'Comparison (B)', scan: scanB },
                ].map(({ tag, scan }) => (
                  <div className="long-viewport" key={`${tag}-${scan.id}`}>
                    <div className="long-viewport-bar">
                      <div>
                        <strong>{tag} · {scan.visitOffset}</strong>
                        <span>{scan.date} · {scan.registrationRate}% aligned</span>
                      </div>
                      <span className={`status ${scan.calibrationStatus === 'calibrated' ? 'status-calibrated' : 'status-warning'}`}>
                        {scan.calibrationStatus === 'calibrated' ? 'Calibrated' : 'Uncalibrated'}
                      </span>
                    </div>
                    <WoundVisual scan={scan} maxArea={maxArea} />
                    <div className="long-viewport-foot">
                      <span>{scan.measurements.surface_area_cm2.toFixed(2)} cm²</span>
                      <span>{scan.measurements.volume_cm3.toFixed(2)} cm³</span>
                      <span>{scan.measurements.max_depth_mm.toFixed(1)} mm deep</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="long-overlay-stage">
                <div className="long-overlay-layer">
                  <WoundVisual scan={scanA} maxArea={maxArea} />
                </div>
                <div
                  className="long-overlay-layer long-overlay-top"
                  style={{ clipPath: `inset(0 ${100 - overlay}% 0 0)` }}
                >
                  <WoundVisual scan={scanB} maxArea={maxArea} translucent />
                </div>
                <div className="long-overlay-badge left">
                  Baseline · {scanA.visitOffset} ({scanA.measurements.surface_area_cm2.toFixed(1)} cm²)
                </div>
                <div className="long-overlay-badge right">
                  Current · {scanB.visitOffset} ({scanB.measurements.surface_area_cm2.toFixed(1)} cm²)
                </div>
                <div className="long-slider-control">
                  <span>{scanA.visitOffset}</span>
                  <input
                    aria-label="Blend between baseline and comparison scan"
                    type="range"
                    min="0"
                    max="100"
                    value={overlay}
                    onChange={e => setOverlay(Number(e.target.value))}
                  />
                  <span>{scanB.visitOffset}</span>
                </div>
              </div>
            )}
          </section>

          {/* Clean 2-Column Trends & Tissue */}
          <div className="long-analysis-grid">
            <section className="card" aria-label="Volume and depth trend">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Volume &amp; depth trend</h2>
                  <span className="card-subtitle">Across all {LONGITUDINAL_SCANS.length} recorded visits</span>
                </div>
                <div className="long-chart-legend">
                  <span><i style={{ background: 'var(--blue)' }} />Volume (cm³)</span>
                  <span><i style={{ background: 'var(--teal)' }} />Max depth (mm)</span>
                </div>
              </div>
              <div className="card-body">
                <DynamicTrendChart scans={LONGITUDINAL_SCANS} scanAId={scanA.id} scanBId={scanB.id} />
              </div>
            </section>

            <section className="card" aria-label="Tissue composition comparison">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Tissue composition</h2>
                  <span className="card-subtitle">{scanA.visitOffset} vs {scanB.visitOffset}</span>
                </div>
              </div>
              <div className="card-body">
                <TissueSummary scanA={scanA} scanB={scanB} />
              </div>
            </section>
          </div>

          {/* Geometric Measurement Table */}
          <section className="card" style={{ marginTop: '16px' }} aria-label="Geometric measurement table">
            <div className="card-header">
              <div>
                <h2 className="card-title">Measurement details</h2>
                <span className="card-subtitle">
                  Comparing {scanA.visitOffset} ({scanA.date}) against {scanB.visitOffset} ({scanB.date})
                </span>
              </div>
              <button
                type="button"
                className="btn-link"
                onClick={() => setShowAllDimensions(prev => !prev)}
              >
                {showAllDimensions ? 'Show primary metrics only' : 'Show width & height'}
              </button>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Baseline ({scanA.visitOffset})</th>
                    <th>Comparison ({scanB.visitOffset})</th>
                    <th>Change</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleMetrics.map(metric => {
                    const a = scanA.measurements[metric.key]
                    const b = scanB.measurements[metric.key]
                    const { diff, pct } = computeDelta(a, b)
                    const badgeClass = diff < 0 ? 'delta-good' : diff > 0 ? 'delta-up' : 'delta-flat'
                    return (
                      <tr key={metric.key}>
                        <td><strong>{metric.label}</strong></td>
                        <td className="tabular">{a.toFixed(metric.decimals)} <span className="muted">{metric.unit}</span></td>
                        <td className="tabular">{b.toFixed(metric.decimals)} <span className="muted">{metric.unit}</span></td>
                        <td>
                          <span className={`long-delta-pill ${badgeClass}`}>
                            {formatSigned(diff, metric.decimals)} {metric.unit} ({formatSigned(pct, 1)}%)
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Compact Clinical Decision-Support Note */}
          <footer className="long-disclaimer">
            <Icon name="shield" size={16} />
            <p>
              <strong>Clinical decision support only:</strong> Automated geometry and tissue estimates are not a diagnosis.
              RGB video does not capture perfusion, infection, warmth, or palpation findings — confirm interpretations with bedside examination.
            </p>
          </footer>
        </div>
      </main>
    </>
  )
}

function KpiDeltaCard({
  label,
  current,
  baseline,
  diffText,
  pctText,
  diff,
}: {
  label: string
  current: string
  baseline: string
  diffText: string
  pctText: string
  diff: number
}) {
  const badgeClass = diff < 0 ? 'delta-good' : diff > 0 ? 'delta-up' : 'delta-flat'
  return (
    <div className="metric-card">
      <div className="metric-head">
        <span>{label}</span>
        <span className={`long-delta-pill ${badgeClass}`}>{pctText}</span>
      </div>
      <div className="metric-value tabular">{current}</div>
      <div className="metric-meta tabular">
        {diffText} vs {baseline}
      </div>
    </div>
  )
}

function WoundVisual({
  scan,
  maxArea,
  translucent = false,
}: {
  scan: WoundScan
  maxArea: number
  translucent?: boolean
}) {
  const areaScale = Math.max(0.68, Math.min(1.02, Math.sqrt(scan.measurements.surface_area_cm2 / Math.max(maxArea, 1))))
  return (
    <div
      className={`long-visual ${translucent ? 'translucent' : ''}`}
      aria-label={`Wound model preview for ${scan.visitOffset}`}
    >
      <div className="long-visual-grid" />
      <svg viewBox="0 0 300 210" role="img" aria-label={`Wound contour for ${scan.visitOffset}`}>
        <defs>
          <radialGradient id={`grad-${scan.id}-${translucent ? 't' : 's'}`} cx="48%" cy="46%">
            <stop offset="0%" stopColor="#0E201D" />
            <stop offset="46%" stopColor="#176B61" />
            <stop offset="76%" stopColor="#10B981" />
            <stop offset="100%" stopColor="#D1FAE5" />
          </radialGradient>
        </defs>
        <g transform={`translate(150 108) scale(${areaScale.toFixed(3)}) translate(-150 -108)`}>
          <ellipse cx="150" cy="166" rx="84" ry="15" fill="#050B0A" opacity="0.55" />
          <path
            d="M56 116 C60 76 92 54 128 60 C158 65 170 46 205 62 C239 78 256 118 235 144 C214 170 183 163 158 179 C125 200 81 172 71 144 Z"
            fill="#DCE7E3"
            opacity="0.9"
          />
          <path
            d="M74 117 C77 89 99 72 128 77 C153 81 167 63 197 75 C223 87 236 117 218 138 C202 156 178 148 156 166 C129 187 95 161 86 140 Z"
            fill={`url(#grad-${scan.id}-${translucent ? 't' : 's'})`}
          />
          <path
            d="M100 116 C103 98 119 89 136 93 C151 96 160 86 181 94 C199 101 205 120 193 134 C179 150 162 140 146 151 C126 165 107 142 102 131 Z"
            fill="#11554E"
            opacity="0.95"
          />
          <path
            d="M122 117 C124 106 134 102 145 105 C154 108 167 103 176 110 C184 117 181 129 173 136 C162 145 151 136 142 141 C130 147 121 134 122 117 Z"
            fill="#0D1917"
          />
        </g>
      </svg>
    </div>
  )
}

function DynamicTrendChart({
  scans,
  scanAId,
  scanBId,
}: {
  scans: WoundScan[]
  scanAId: string
  scanBId: string
}) {
  const volumes = scans.map(s => s.measurements.volume_cm3)
  const depths = scans.map(s => s.measurements.max_depth_mm)

  const vMax = Math.max(...volumes, 1) * 1.15
  const vMin = Math.min(...volumes) * 0.75
  const dMax = Math.max(...depths, 1) * 1.15
  const dMin = Math.min(...depths) * 0.75

  const width = 460
  const padX = 62
  const topY = 26
  const bottomY = 148
  const stepX = scans.length > 1 ? (width - padX * 2) / (scans.length - 1) : 0

  const mapY = (val: number, min: number, max: number) => {
    const ratio = max === min ? 0.5 : (val - min) / (max - min)
    return bottomY - ratio * (bottomY - topY)
  }

  const volPts = scans.map((s, i) => ({
    x: padX + i * stepX,
    y: mapY(s.measurements.volume_cm3, vMin, vMax),
    val: s.measurements.volume_cm3,
    scan: s,
  }))
  const depPts = scans.map((s, i) => ({
    x: padX + i * stepX,
    y: mapY(s.measurements.max_depth_mm, dMin, dMax),
    val: s.measurements.max_depth_mm,
    scan: s,
  }))

  return (
    <div className="long-chart-wrap">
      <svg viewBox={`0 0 ${width} 190`} role="img" aria-label="Volume and depth trend across visits">
        {[topY, (topY + bottomY) / 2, bottomY].map(y => (
          <line key={y} x1="20" x2={width - 20} y1={y} y2={y} stroke="#E5ECE9" strokeWidth="1" />
        ))}

        <polyline
          points={volPts.map(p => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke="#2878A8"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <polyline
          points={depPts.map(p => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke="#176B61"
          strokeWidth="2.8"
          strokeDasharray="6 4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {volPts.map(p => {
          const selected = p.scan.id === scanAId || p.scan.id === scanBId
          return (
            <g key={`v-${p.scan.id}`}>
              <circle
                cx={p.x}
                cy={p.y}
                r={selected ? 6 : 4.5}
                fill={selected ? '#2878A8' : '#FFFFFF'}
                stroke="#2878A8"
                strokeWidth="2.5"
              />
              <text x={p.x} y={p.y - 11} textAnchor="middle" fill="#1F628B" fontSize="11" fontWeight="700">
                {p.val.toFixed(2)} cm³
              </text>
            </g>
          )
        })}

        {depPts.map(p => {
          const selected = p.scan.id === scanAId || p.scan.id === scanBId
          return (
            <g key={`d-${p.scan.id}`}>
              <circle
                cx={p.x}
                cy={p.y}
                r={selected ? 6 : 4.5}
                fill={selected ? '#176B61' : '#FFFFFF'}
                stroke="#176B61"
                strokeWidth="2.5"
              />
              <text x={p.x} y={p.y + 18} textAnchor="middle" fill="#176B61" fontSize="11" fontWeight="700">
                {p.val.toFixed(1)} mm
              </text>
            </g>
          )
        })}

        {scans.map((s, i) => {
          const x = padX + i * stepX
          const tag = s.id === scanAId && s.id === scanBId
            ? ' (A/B)'
            : s.id === scanAId
              ? ' (A)'
              : s.id === scanBId
                ? ' (B)'
                : ''
          return (
            <text
              key={s.id}
              x={x}
              y="180"
              textAnchor="middle"
              fill={tag ? '#152522' : '#687874'}
              fontSize="12"
              fontWeight={tag ? '700' : '500'}
            >
              {s.visitOffset}{tag}
            </text>
          )
        })}
      </svg>
    </div>
  )
}

function TissueSummary({ scanA, scanB }: { scanA: WoundScan; scanB: WoundScan }) {
  const bothAvailable = Boolean(scanA.tissue && scanB.tissue)

  return (
    <div className="long-tissue-stack">
      {[
        { label: `Baseline · ${scanA.visitOffset}`, scan: scanA, compareTo: null as WoundScan | null },
        { label: `Comparison · ${scanB.visitOffset}`, scan: scanB, compareTo: bothAvailable ? scanA : null },
      ].map(({ label, scan, compareTo }) => (
        <div className="long-tissue-block" key={`${label}-${scan.id}`}>
          <div className="long-tissue-head">
            <strong>{label}</strong>
            <span className="muted">{scan.date}</span>
          </div>

          {scan.tissue ? (
            <>
              <div className="long-tissue-stacked-bar" aria-label={`Tissue split for ${scan.visitOffset}`}>
                {TISSUES.map(t => (
                  <span
                    key={t.key}
                    style={{ width: `${scan.tissue![t.key]}%`, background: t.color }}
                    title={`${t.label}: ${scan.tissue![t.key]}%`}
                  />
                ))}
              </div>
              <div className="long-tissue-rows">
                {TISSUES.map(t => {
                  const val = scan.tissue![t.key]
                  const prev = compareTo?.tissue?.[t.key]
                  const delta = prev != null ? val - prev : null
                  return (
                    <div className="long-tissue-row" key={t.key}>
                      <span className="long-tissue-name">
                        <i style={{ background: t.color }} />
                        {t.label}
                      </span>
                      <span className="tabular long-tissue-val">
                        <strong>{val}%</strong>
                        {delta != null && delta !== 0 && (
                          <span className="muted"> ({delta > 0 ? '+' : ''}{delta}%)</span>
                        )}
                      </span>
                    </div>
                  )
                })}
              </div>
              <p className="helper" style={{ marginTop: '8px' }}>
                Wound fraction of box: <strong>{scan.tissue.wound_fraction_of_box}%</strong>
              </p>
            </>
          ) : (
            <div className="long-tissue-missing">
              <Icon name="layers" size={16} />
              <div>
                <strong>Tissue analysis not yet available</strong>
                <p>No saved tissue breakdown for {scan.visitOffset}. Run tissue analysis from the 3D viewer to populate this visit.</p>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
