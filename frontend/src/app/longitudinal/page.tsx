'use client'

import { Suspense, useMemo, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { readScopedForm, completeScopedForm } from '@/lib/scopedForm.mjs'
import { PatientReview } from './LongitudinalReview'
import Navbar from '../components/Navbar'
import { Icon } from '../components/Icons'
import {
  LONGITUDINAL_SCANS,
  type WoundMeasurements,
  type WoundScan,
} from '@/lib/longitudinalFixtures'
import useLongitudinal, {
  formatShortDate,
  type MetricStatPoint,
} from './useLongitudinal'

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

function computeDelta(base: number | null | undefined, current: number | null | undefined) {
  if (base == null || current == null) return { diff: null as number | null, pct: null as number | null }
  const diff = current - base
  const pct = base === 0 ? null : (diff / base) * 100
  return { diff, pct }
}

function formatSigned(value: number | null | undefined, decimals: number) {
  if (value == null) return '—'
  return `${value > 0 ? '+' : ''}${value.toFixed(decimals)}`
}

interface WoundForm {
  showNewWound: boolean
  woundLabel: string
  woundLocation: string
  obsText: string
  observationScanId: string
  busy: boolean
  notice: { text: string; isError: boolean } | null
}
const EMPTY_FORM: WoundForm = { showNewWound: false, woundLabel: '', woundLocation: '', obsText: '', observationScanId: '', busy: false, notice: null }

export default function LongitudinalPage() {
  return <Suspense fallback={<div className="empty" role="status">Loading wound progress…</div>}><LongitudinalContent /></Suspense>
}

function LongitudinalContent() {
  const [samplePreview, setSamplePreview] = useState(false)
  const [viewMode, setViewMode] = useState<ViewMode>('side')
  const [overlay, setOverlay] = useState(50)
  const [showAllDimensions, setShowAllDimensions] = useState(false)
  const [exported, setExported] = useState(false)

  const data = useLongitudinal(samplePreview)
  const params = useSearchParams()
  const context = JSON.stringify([params.toString(), data.selectedPatientId, data.selectedWoundId, samplePreview])
  const [form, setForm] = useState<{ context: string; value: WoundForm } | null>(null)
  const { showNewWound, woundLabel, woundLocation, obsText, observationScanId, busy, notice } = readScopedForm(form, context, EMPTY_FORM) as WoundForm
  const editForm = (patch: Partial<WoundForm>) => setForm(previous => ({ context, value: { ...readScopedForm(previous, context, EMPTY_FORM), ...patch } }))
  // Async handlers capture their originating context. A late completion may not
  // overwrite a new wound's draft, busy state, or success/error messages.
  const finishForm = (patch: Partial<WoundForm>) => setForm(previous => completeScopedForm(previous, context, patch))
  const setShowNewWound = (value: boolean) => editForm({ showNewWound: value })
  const setWoundLabel = (value: string) => editForm({ woundLabel: value })
  const setWoundLocation = (value: string) => editForm({ woundLocation: value })
  const setObsText = (value: string) => editForm({ obsText: value })
  const setObservationScanId = (value: string) => editForm({ observationScanId: value })
  const setBusy = (value: boolean) => editForm({ busy: value })
  const setNotice = (value: WoundForm['notice']) => editForm({ notice: value })

  const displayScans: WoundScan[] = useMemo(
    () => (samplePreview ? LONGITUDINAL_SCANS : []),
    [samplePreview],
  )

  const scanA = displayScans.find(s => s.id === data.scanAId) ?? displayScans[0] ?? null
  const scanB = displayScans.find(s => s.id === data.scanBId) ?? displayScans[displayScans.length - 1] ?? null

  const activePatient = data.patients.find(p => p.id === data.selectedPatientId) || null
  const activeWound = data.wounds.find(w => w.id === data.selectedWoundId) || null

  const caveatNotes = useMemo(() => {
    if (!samplePreview && data.comparison) return data.comparison.caveats
    if (!scanA || !scanB) return []
    const issues: string[] = []
    for (const scan of [scanA, scanB]) {
      if (scan.calibrationStatus !== 'calibrated') issues.push(`${scan.visitOffset} (${scan.date}) is uncalibrated`)
      else if (scan.alignmentStatus !== 'aligned') issues.push(`${scan.visitOffset} (${scan.date}) has an alignment caveat`)
    }
    return [...new Set(issues)]
  }, [samplePreview, data.comparison, scanA, scanB])

  const hasCaveat = caveatNotes.length > 0
  const maxArea = useMemo(() => Math.max(...displayScans.map(s => s.measurements.surface_area_cm2), 1), [displayScans])

  const metricDelta = (key: keyof WoundMeasurements) => {
    const apiDelta = !samplePreview ? data.comparison?.geometric_changes?.[key] : null
    if (apiDelta) {
      return { baseline: apiDelta.baseline, comparison: apiDelta.comparison, diff: apiDelta.absolute_change, pct: apiDelta.percent_change }
    }
    const baseline = scanA?.measurements?.[key] ?? null
    const comparison = scanB?.measurements?.[key] ?? null
    return { baseline, comparison, ...computeDelta(baseline, comparison) }
  }

  const areaDelta = metricDelta('surface_area_cm2')
  const volumeDelta = metricDelta('volume_cm3')
  const depthDelta = metricDelta('max_depth_mm')

  const trajectory = useMemo(() => {
    if (!samplePreview && data.comparison?.trend) {
      const icon = data.comparison.trend.code === 'decreasing'
        ? 'trendDown'
        : data.comparison.trend.code === 'increasing' ? 'trendUp' : 'activity'
      return { label: data.comparison.trend.label, tone: data.comparison.trend.tone, icon }
    }
    if (!scanA || !scanB) return { label: 'Insufficient data', tone: 'neutral' as const, icon: 'activity' }
    if (scanA.id === scanB.id) return { label: 'Same visit selected', tone: 'neutral' as const, icon: 'activity' }
    const diffs = [areaDelta.diff, volumeDelta.diff, depthDelta.diff].filter((d): d is number => d != null)
    if (diffs.length === 3 && diffs.every(d => d < 0)) return { label: 'Decreasing in size', tone: 'positive' as const, icon: 'trendDown' }
    if (diffs.length === 3 && diffs.every(d => d > 0)) return { label: 'Increasing in size', tone: 'negative' as const, icon: 'trendUp' }
    return { label: 'Mixed changes', tone: 'neutral' as const, icon: 'activity' }
  }, [samplePreview, data.comparison, scanA, scanB, areaDelta.diff, volumeDelta.diff, depthDelta.diff])

  const visibleMetrics = showAllDimensions ? METRICS : METRICS.filter(m => m.primary)

  const toggleSamplePreview = () => {
    const next = !samplePreview
    setSamplePreview(next)
    setNotice(null)
    setObservationScanId('')
    if (next) {
      data.setScanAId(LONGITUDINAL_SCANS[0].id)
      data.setScanBId(LONGITUDINAL_SCANS[LONGITUDINAL_SCANS.length - 1].id)
    } else {
      data.setScanAId('')
      data.setScanBId('')
    }
  }

  const submitWound = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!woundLabel.trim() || busy) return
    setBusy(true)
    setNotice(null)
    try {
      const created = await data.createWound(woundLabel, woundLocation)
      finishForm({ woundLabel: '', woundLocation: '', showNewWound: false, notice: { text: `Created wound "${created.label}".`, isError: false } })
    } catch (err) {
      if (!data.handleAuthError(err, 'Could not create wound.')) {
        finishForm({ notice: { text: (err as { message?: string })?.message || 'Could not create wound.', isError: true } })
      }
    } finally {
      finishForm({ busy: false })
    }
  }

  const assignScan = async (scanId: string) => {
    setNotice(null)
    try {
      await data.linkScan(scanId)
      finishForm({ notice: { text: 'Assigned scan to the selected wound.', isError: false } })
    } catch (err) {
      if (!data.handleAuthError(err, 'Could not assign scan.')) {
        finishForm({ notice: { text: (err as { message?: string })?.message || 'Could not assign scan.', isError: true } })
      }
    }
  }

  const submitObservation = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!obsText.trim() || busy) return
    setBusy(true)
    setNotice(null)
    try {
      await data.addObservation(obsText, observationScanId || null)
      finishForm({ obsText: '', observationScanId: '', notice: { text: 'Saved clinician observation.', isError: false } })
    } catch (err) {
      if (!data.handleAuthError(err, 'Could not save observation.')) {
        finishForm({ notice: { text: (err as { message?: string })?.message || 'Could not save observation.', isError: true } })
      }
    } finally {
      finishForm({ busy: false })
    }
  }

  const handleExport = () => {
    if (!scanA || !scanB) return
    const subject = samplePreview
      ? 'Patient: Maria Santos (PT-001) — Left plantar ulcer [SAMPLE PREVIEW]'
      : `Patient: ${activePatient?.name || 'Unknown'} (${activePatient?.patient_code || '—'}) — ${activeWound?.label || 'Wound'}`
    const lines = [
      'Wound-Splat Longitudinal Comparison Summary (Clinical Decision Support)',
      subject,
      `Baseline: ${scanA.visitOffset} (${scanA.date}) [${scanA.calibrationStatus}]`,
      `Comparison: ${scanB.visitOffset} (${scanB.date}) [${scanB.calibrationStatus}]`,
      '',
      'Geometric Changes:',
      ...METRICS.map(m => {
        const d = metricDelta(m.key)
        const aTxt = d.baseline != null ? d.baseline.toFixed(m.decimals) : 'N/A'
        const bTxt = d.comparison != null ? d.comparison.toFixed(m.decimals) : 'N/A'
        return `- ${m.label}: ${aTxt} -> ${bTxt} ${m.unit} (${formatSigned(d.diff, m.decimals)} ${m.unit}, ${formatSigned(d.pct, 1)}%)`
      }),
      '',
      `Caveats: ${hasCaveat ? caveatNotes.join('; ') : 'None (both scans calibrated & aligned)'}`,
      'Note: Automated measurements are decision support only and not a diagnosis or healing prediction.',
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

  const headerName = samplePreview ? 'Maria Santos' : (activePatient?.name || 'No patient selected')
  const headerSub = samplePreview
    ? 'PT-001 · Left plantar ulcer (Sample)'
    : `${activePatient?.patient_code || '—'} · ${activeWound?.label || 'No wound selected'}`
  const initials = headerName.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || 'WS'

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
                Compare visits to review geometric changes, statistical summaries, tissue shifts, and clinician observations.
              </p>
            </div>
            <div className="long-header-right">
              <div className="patient-chip">
                <span className="patient-avatar">{initials}</span>
                <div>
                  <strong>{headerName}</strong>
                  <span>{headerSub}</span>
                </div>
              </div>
              <button type="button" className={`btn ${samplePreview ? 'btn-primary' : 'btn-secondary'}`} onClick={toggleSamplePreview}>
                {samplePreview ? 'Exit sample preview' : 'Preview sample data'}
              </button>
              <button type="button" className="btn btn-secondary" onClick={handleExport} disabled={!samplePreview || !scanA || !scanB} hidden={!samplePreview}>
                <Icon name="download" size={15} />
                {exported ? 'Summary saved' : 'Export summary'}
              </button>
            </div>
          </header>

          {samplePreview && (
            <div className="long-caveat notice notice-warning" role="status">
              <Icon name="alert" size={17} />
              <div>
                <strong>Sample preview mode:</strong> Showing synthetic fixture visits (not live clinic records). Exit preview to view database records.
              </div>
            </div>
          )}

          {data.loadError && (
            <div className="dashboard-banner notice notice-error" role="alert" style={{ marginBottom: '16px' }}>
              <div><strong>Could not load longitudinal data</strong><span> · {data.loadError}</span></div>
              <button type="button" className="btn btn-secondary" onClick={data.refresh}>Retry</button>
            </div>
          )}

          {notice && (
            <div className={`notice ${notice.isError ? 'notice-error' : 'notice-success'}`} role="status" style={{ marginBottom: '16px' }}>
              {notice.text}
            </div>
          )}

          {!samplePreview && (
            <section className="card long-selector-card" aria-label="Select patient and tracked wound">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
                <label className="long-select-field" style={{ flex: '1 1 220px' }}>
                  <span>Patient</span>
                  <select
                    className="select"
                    value={data.selectedPatientId}
                    onChange={e => { setObsText(''); setObservationScanId(''); setShowNewWound(false); data.selectPatient(e.target.value) }}
                    disabled={data.loading || data.patients.length === 0}
                  >
                    {data.patients.length === 0
                      ? <option value="">No registered patients yet</option>
                      : data.patients.map(p => <option key={p.id} value={p.id}>{p.name} ({p.patient_code})</option>)}
                  </select>
                </label>

                <label className="long-select-field" style={{ flex: '1 1 240px' }}>
                  <span>Tracked wound</span>
                  <select
                    className="select"
                    value={data.selectedWoundId}
                    onChange={e => { setObsText(''); setObservationScanId(''); data.selectWound(e.target.value) }}
                    disabled={!data.selectedPatientId || data.wounds.length === 0}
                  >
                    <option value="">Unassigned scans</option>
                    {data.wounds.map(w => (
                        <option key={w.id} value={w.id}>
                          {w.label} ({w.assessment_count} {w.assessment_count === 1 ? 'visit' : 'visits'})
                        </option>
                      ))}
                  </select>
                </label>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" className="btn btn-secondary" disabled={!data.selectedPatientId} onClick={() => setShowNewWound(!showNewWound)}>
                    {showNewWound ? 'Cancel' : '+ New wound'}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={data.refresh} disabled={data.loading}>
                    <Icon name="refresh" size={15} />
                    Refresh
                  </button>
                </div>
              </div>

              {showNewWound && data.selectedPatientId && (
                <form
                  onSubmit={submitWound}
                  style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '14px', paddingTop: '14px', borderTop: '1px solid var(--border)' }}
                >
                  <input
                    className="input"
                    style={{ flex: '1 1 220px' }}
                    placeholder="Wound label (e.g. Left plantar ulcer)"
                    value={woundLabel}
                    onChange={e => setWoundLabel(e.target.value)}
                    required
                    minLength={2}
                  />
                  <input
                    className="input"
                    style={{ flex: '1 1 200px' }}
                    placeholder="Anatomical location (optional)"
                    value={woundLocation}
                    onChange={e => setWoundLocation(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary" disabled={busy || woundLabel.trim().length < 2}>
                    {busy ? 'Saving…' : 'Create wound'}
                  </button>
                </form>
              )}

              {data.selectedWoundId && data.unassignedScans.length > 0 && (
                <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px dashed var(--border)' }}>
                  <p className="helper" style={{ marginBottom: '8px' }}>
                    <strong>{data.unassignedScans.length}</strong> unassigned scan{data.unassignedScans.length === 1 ? '' : 's'} for this patient — click to assign to {activeWound?.label}:
                  </p>
                  <div className="visit-pill-row">
                    {data.unassignedScans.map(s => (
                      <button key={s.scan_id} type="button" className="visit-pill" onClick={() => assignScan(s.scan_id)}>
                        <span className={`calib-dot ${s.scale_calibrated ? 'calibrated' : 'uncalibrated'}`} />
                        <span>Assign {s.video_filename}</span>
                        <span className="visit-pill-date">{formatShortDate(s.assessment_date)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

              {!samplePreview && data.summary && (
                <section className="card" style={{ marginBottom: '16px' }} aria-label="Longitudinal statistical summary">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">Statistical summary</h2>
                      <span className="card-subtitle">
                        {data.summary.counts.eligible_for_summary} of {data.summary.counts.total_assessments} visit(s) included ({data.summary.metric_basis === 'calibrated_only' ? 'calibrated only' : 'including uncalibrated'})
                      </span>
                    </div>
                    <span className="helper">Actual calibrated measurements only · excludes demo values</span>
                  </div>
                  {data.summary.caveats.length > 0 && (
                    <div style={{ padding: '10px 20px 0' }}>
                      <div className="notice notice-warning" role="status">{data.summary.caveats.join(' ')}</div>
                    </div>
                  )}
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr><th>Metric</th><th>Initial</th><th>Latest</th><th>Average</th><th>Largest</th><th>Smallest</th></tr>
                      </thead>
                      <tbody>
                        {visibleMetrics.map(m => {
                          const stat = data.summary?.metrics[m.key]
                          const fmt = (pt: MetricStatPoint | null | undefined) => (pt ? `${pt.value.toFixed(m.decimals)} ${m.unit}` : '—')
                          return (
                            <tr key={m.key}>
                              <td><strong>{m.label}</strong></td>
                              <td className="tabular">{fmt(stat?.initial)}</td>
                              <td className="tabular">{fmt(stat?.latest)}</td>
                              <td className="tabular">{stat?.average != null ? `${stat.average.toFixed(m.decimals)} ${m.unit}` : '—'}</td>
                              <td className="tabular">{fmt(stat?.largest)}</td>
                              <td className="tabular">{fmt(stat?.smallest)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
          {!samplePreview ? (
            data.loading ? <div className="empty" role="status">Loading wound records…</div> :
            activePatient ? <>
              {!data.selectedWoundId && <div className="notice notice-warning" style={{ marginBottom: 16 }}>Unassigned scans — create/select a wound and assign visits above to track one wound site over time. These scans have not been grouped automatically.</div>}
              <PatientReview key={activePatient.id + ':' + data.selectedWoundId} patient={activePatient}
                woundId={data.selectedWoundId} preferredScanId={data.preferredScanId} refresh={data.refreshTick} />
            </> : !data.loadError && <section className="card empty"><strong>No patients registered</strong><Link href="/admin?tab=register" className="btn btn-primary">Register a patient</Link></section>
          ) : scanA && scanB && (
            <>
              <section className="card long-selector-card" aria-label="Select visits to compare">
                <div className="long-visit-pills">
                  <span className="long-strip-label">Recorded visits</span>
                  <div className="visit-pill-row">
                    {displayScans.map(scan => {
                      const isA = scan.id === scanA.id
                      const isB = scan.id === scanB.id
                      return (
                        <button
                          key={scan.id}
                          type="button"
                          className={`visit-pill ${isA || isB ? 'active' : ''}`}
                          onClick={() => { if (scan.id !== scanA.id) data.setScanBId(scan.id) }}
                        >
                          <span className={`calib-dot ${scan.calibrationStatus}`} aria-hidden="true" />
                          <strong>{scan.visitOffset}</strong>
                          <span className="visit-pill-date">{scan.date}</span>
                          {(isA || isB) && <span className="visit-pill-tag">{isA && isB ? 'A & B' : isA ? 'Baseline' : 'Current'}</span>}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="long-pair-controls">
                  <label className="long-select-field">
                    <span>Baseline (A)</span>
                    <select className="select" value={scanA.id} onChange={e => data.setScanAId(e.target.value)}>
                      {displayScans.map(scan => (
                        <option key={scan.id} value={scan.id}>{scan.visitOffset} · {scan.date} ({scan.label})</option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    className="btn btn-secondary long-swap-btn"
                    aria-label="Swap baseline and comparison visits"
                    onClick={() => { data.setScanAId(scanB.id); data.setScanBId(scanA.id) }}
                  >
                    <Icon name="swap" size={16} />
                  </button>

                  <label className="long-select-field">
                    <span>Comparison (B)</span>
                    <select className="select" value={scanB.id} onChange={e => data.setScanBId(e.target.value)}>
                      {displayScans.map(scan => (
                        <option key={scan.id} value={scan.id}>{scan.visitOffset} · {scan.date} ({scan.label})</option>
                      ))}
                    </select>
                  </label>
                </div>
              </section>

              {hasCaveat && (
                <div className="long-caveat notice notice-warning" role="status">
                  <Icon name="alert" size={17} />
                  <div>
                    <strong>Interpret changes with caution:</strong> {caveatNotes.join(' ')}
                    {' '}Lighting, camera angle, or missing scale calibration can affect apparent size differences.
                  </div>
                </div>
              )}

              <section className="grid-4 long-kpi-grid" aria-label="Key wound measurement changes">
                <KpiDeltaCard
                  label="Surface area"
                  current={areaDelta.comparison != null ? `${areaDelta.comparison.toFixed(2)} cm²` : '—'}
                  baseline={areaDelta.baseline != null ? `${areaDelta.baseline.toFixed(2)} cm²` : '—'}
                  diffText={`${formatSigned(areaDelta.diff, 2)} cm²`}
                  pctText={`${formatSigned(areaDelta.pct, 1)}%`}
                  diff={areaDelta.diff ?? 0}
                />
                <KpiDeltaCard
                  label="Cavity volume"
                  current={volumeDelta.comparison != null ? `${volumeDelta.comparison.toFixed(2)} cm³` : '—'}
                  baseline={volumeDelta.baseline != null ? `${volumeDelta.baseline.toFixed(2)} cm³` : '—'}
                  diffText={`${formatSigned(volumeDelta.diff, 2)} cm³`}
                  pctText={`${formatSigned(volumeDelta.pct, 1)}%`}
                  diff={volumeDelta.diff ?? 0}
                />
                <KpiDeltaCard
                  label="Max depth"
                  current={depthDelta.comparison != null ? `${depthDelta.comparison.toFixed(1)} mm` : '—'}
                  baseline={depthDelta.baseline != null ? `${depthDelta.baseline.toFixed(1)} mm` : '—'}
                  diffText={`${formatSigned(depthDelta.diff, 1)} mm`}
                  pctText={`${formatSigned(depthDelta.pct, 1)}%`}
                  diff={depthDelta.diff ?? 0}
                />
                <div className="metric-card">
                  <div className="metric-head">
                    <span>Observed trend</span>
                    <span className="metric-icon"><Icon name={trajectory.icon} size={16} /></span>
                  </div>
                  <div className={`long-trend-verdict ${trajectory.tone}`}>{trajectory.label}</div>
                  <div className="metric-meta">{scanA.visitOffset} → {scanB.visitOffset} · {hasCaveat ? 'Scale caveat' : 'Calibrated pair'}</div>
                </div>
              </section>



              <section className="card long-stage-card" aria-label="Visual scan comparison">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">Scan comparison</h2>
                    <span className="card-subtitle">Relative wound footprint scaled from measured surface area</span>
                  </div>
                  <div className="tabs" role="tablist" aria-label="Comparison view mode">
                    <button type="button" role="tab" aria-selected={viewMode === 'side'} className={`tab ${viewMode === 'side' ? 'active' : ''}`} onClick={() => setViewMode('side')}>Side-by-Side</button>
                    <button type="button" role="tab" aria-selected={viewMode === 'overlay'} className={`tab ${viewMode === 'overlay' ? 'active' : ''}`} onClick={() => setViewMode('overlay')}>Overlay Slider</button>
                  </div>
                </div>

                {viewMode === 'side' ? (
                  <div className="long-side-stage">
                    {[{ tag: 'Baseline (A)', scan: scanA }, { tag: 'Comparison (B)', scan: scanB }].map(({ tag, scan }) => (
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
                    <div className="long-overlay-layer"><WoundVisual scan={scanA} maxArea={maxArea} /></div>
                    <div className="long-overlay-layer long-overlay-top" style={{ clipPath: `inset(0 ${100 - overlay}% 0 0)` }}>
                      <WoundVisual scan={scanB} maxArea={maxArea} translucent />
                    </div>
                    <div className="long-overlay-badge left">Baseline · {scanA.visitOffset} ({scanA.measurements.surface_area_cm2.toFixed(1)} cm²)</div>
                    <div className="long-overlay-badge right">Current · {scanB.visitOffset} ({scanB.measurements.surface_area_cm2.toFixed(1)} cm²)</div>
                    <div className="long-slider-control">
                      <span>{scanA.visitOffset}</span>
                      <input aria-label="Blend between baseline and comparison scan" type="range" min="0" max="100" value={overlay} onChange={e => setOverlay(Number(e.target.value))} />
                      <span>{scanB.visitOffset}</span>
                    </div>
                  </div>
                )}
              </section>

              <div className="long-analysis-grid">
                <section className="card" aria-label="Volume and depth trend">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">Volume &amp; depth trend</h2>
                      <span className="card-subtitle">Across all {displayScans.length} measured visit(s)</span>
                    </div>
                    <div className="long-chart-legend">
                      <span><i style={{ background: 'var(--blue)' }} />Volume (cm³)</span>
                      <span><i style={{ background: 'var(--teal)' }} />Max depth (mm)</span>
                    </div>
                  </div>
                  <div className="card-body">
                    <DynamicTrendChart scans={displayScans} scanAId={scanA.id} scanBId={scanB.id} />
                  </div>
                </section>

                <section className="card" aria-label="Tissue composition comparison">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">Tissue composition</h2>
                      <span className="card-subtitle">{scanA.visitOffset} vs {scanB.visitOffset}</span>
                    </div>
                  </div>
                  <div className="card-body"><TissueSummary scanA={scanA} scanB={scanB} /></div>
                </section>
              </div>

              <section className="card" style={{ marginTop: '16px' }} aria-label="Geometric measurement table">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">Measurement details</h2>
                    <span className="card-subtitle">Comparing {scanA.visitOffset} ({scanA.date}) against {scanB.visitOffset} ({scanB.date})</span>
                  </div>
                  <button type="button" className="btn-link" onClick={() => setShowAllDimensions(prev => !prev)}>
                    {showAllDimensions ? 'Show primary metrics only' : 'Show width & height'}
                  </button>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr><th>Metric</th><th>Baseline ({scanA.visitOffset})</th><th>Comparison ({scanB.visitOffset})</th><th>Change</th></tr>
                    </thead>
                    <tbody>
                      {visibleMetrics.map(metric => {
                        const d = metricDelta(metric.key)
                        const badgeClass = d.diff == null || d.diff === 0 ? 'delta-flat' : d.diff < 0 ? 'delta-good' : 'delta-up'
                        return (
                          <tr key={metric.key}>
                            <td><strong>{metric.label}</strong></td>
                            <td className="tabular">{d.baseline != null ? d.baseline.toFixed(metric.decimals) : '—'} <span className="muted">{metric.unit}</span></td>
                            <td className="tabular">{d.comparison != null ? d.comparison.toFixed(metric.decimals) : '—'} <span className="muted">{metric.unit}</span></td>
                            <td>
                              <span className={`long-delta-pill ${badgeClass}`}>
                                {formatSigned(d.diff, metric.decimals)} {metric.unit}
                                {d.pct != null ? ` (${formatSigned(d.pct, 1)}%)` : ''}
                              </span>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {!samplePreview && data.selectedWoundId && (
            <section className="card" style={{ marginTop: '16px' }} aria-label="Doctor observations">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Doctor&apos;s observations</h2>
                  <span className="card-subtitle">Recorded bedside notes attributed to the authenticated clinician</span>
                </div>
              </div>
              <div className="card-body">
                <form onSubmit={submitObservation} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <textarea
                    className="input"
                    rows={3}
                    placeholder="Record bedside observations (e.g. peri-wound skin condition, exudate, offloading)…"
                    value={obsText}
                    onChange={e => setObsText(e.target.value)}
                    maxLength={2000}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <label className="long-select-field">
                      <span>Attach note to</span>
                      <select className="select" value={observationScanId} onChange={e => setObservationScanId(e.target.value)}>
                        <option value="">General wound observation</option>
                        {data.assessments.map(a => <option key={a.scan_id} value={a.scan_id}>{a.visit_label} · {formatShortDate(a.assessment_date)}</option>)}
                      </select>
                    </label>
                    <button type="submit" className="btn btn-primary" disabled={busy || !obsText.trim()}>
                      {busy ? 'Saving…' : 'Save observation'}
                    </button>
                  </div>
                </form>

                {data.observations.length === 0 ? (
                  <p className="helper" style={{ marginTop: '14px' }}>No clinician observations recorded for this wound yet.</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '16px' }}>
                    {data.observations.map(obs => (
                      <article key={obs.id} style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--canvas)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '6px', fontSize: '12.5px' }}>
                          <strong>{obs.doctor_name || 'Clinician'}</strong>
                          <span className="muted">
                            {new Date(obs.observed_at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}
                            {obs.scan_id ? ' · Linked visit' : ' · General wound note'}
                          </span>
                        </div>
                        <p style={{ fontSize: '13.5px', lineHeight: 1.55, color: 'var(--heading)', whiteSpace: 'pre-wrap' }}>{obs.observation_text}</p>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          <footer className="long-disclaimer">
            <Icon name="shield" size={16} />
            <p>
              <strong>Clinical decision support only:</strong> Automated geometry and tissue estimates are not a diagnosis or healing prediction.
              RGB video does not capture perfusion, infection, warmth, or palpation findings — confirm interpretations with bedside examination.
            </p>
          </footer>
        </div>
      </main>
    </>
  )
}

function KpiDeltaCard({
  label, current, baseline, diffText, pctText, diff,
}: {
  label: string; current: string; baseline: string; diffText: string; pctText: string; diff: number
}) {
  const badgeClass = diff < 0 ? 'delta-good' : diff > 0 ? 'delta-up' : 'delta-flat'
  return (
    <div className="metric-card">
      <div className="metric-head">
        <span>{label}</span>
        <span className={`long-delta-pill ${badgeClass}`}>{pctText}</span>
      </div>
      <div className="metric-value tabular">{current}</div>
      <div className="metric-meta tabular">{diffText} vs {baseline}</div>
    </div>
  )
}

function WoundVisual({ scan, maxArea, translucent = false }: { scan: WoundScan; maxArea: number; translucent?: boolean }) {
  const areaScale = Math.max(0.68, Math.min(1.02, Math.sqrt(scan.measurements.surface_area_cm2 / Math.max(maxArea, 1))))
  return (
    <div className={`long-visual ${translucent ? 'translucent' : ''}`} aria-label={`Wound model preview for ${scan.visitOffset}`}>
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
          <path d="M56 116 C60 76 92 54 128 60 C158 65 170 46 205 62 C239 78 256 118 235 144 C214 170 183 163 158 179 C125 200 81 172 71 144 Z" fill="#DCE7E3" opacity="0.9" />
          <path d="M74 117 C77 89 99 72 128 77 C153 81 167 63 197 75 C223 87 236 117 218 138 C202 156 178 148 156 166 C129 187 95 161 86 140 Z" fill={`url(#grad-${scan.id}-${translucent ? 't' : 's'})`} />
          <path d="M100 116 C103 98 119 89 136 93 C151 96 160 86 181 94 C199 101 205 120 193 134 C179 150 162 140 146 151 C126 165 107 142 102 131 Z" fill="#11554E" opacity="0.95" />
          <path d="M122 117 C124 106 134 102 145 105 C154 108 167 103 176 110 C184 117 181 129 173 136 C162 145 151 136 142 141 C130 147 121 134 122 117 Z" fill="#0D1917" />
        </g>
      </svg>
    </div>
  )
}

function DynamicTrendChart({ scans, scanAId, scanBId }: { scans: WoundScan[]; scanAId: string; scanBId: string }) {
  const volumes = scans.map(s => s.measurements.volume_cm3)
  const depths = scans.map(s => s.measurements.max_depth_mm)
  const vMax = Math.max(...volumes, 1) * 1.15
  const vMin = Math.min(...volumes, 0) * 0.75
  const dMax = Math.max(...depths, 1) * 1.15
  const dMin = Math.min(...depths, 0) * 0.75
  const width = 460
  const padX = 62
  const topY = 26
  const bottomY = 148
  const stepX = scans.length > 1 ? (width - padX * 2) / (scans.length - 1) : 0
  const mapY = (val: number, min: number, max: number) => bottomY - (max === min ? 0.5 : (val - min) / (max - min)) * (bottomY - topY)

  const volPts = scans.map((s, i) => ({ x: scans.length === 1 ? width / 2 : padX + i * stepX, y: mapY(s.measurements.volume_cm3, vMin, vMax), val: s.measurements.volume_cm3, scan: s }))
  const depPts = scans.map((s, i) => ({ x: scans.length === 1 ? width / 2 : padX + i * stepX, y: mapY(s.measurements.max_depth_mm, dMin, dMax), val: s.measurements.max_depth_mm, scan: s }))

  return (
    <div className="long-chart-wrap">
      <svg viewBox={`0 0 ${width} 190`} role="img" aria-label="Volume and depth trend across visits">
        {[topY, (topY + bottomY) / 2, bottomY].map(y => <line key={y} x1="20" x2={width - 20} y1={y} y2={y} stroke="#E5ECE9" strokeWidth="1" />)}
        {scans.length > 1 && (
          <>
            <polyline points={volPts.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#2878A8" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
            <polyline points={depPts.map(p => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#176B61" strokeWidth="2.8" strokeDasharray="6 4" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {volPts.map(p => {
          const selected = p.scan.id === scanAId || p.scan.id === scanBId
          return (
            <g key={`v-${p.scan.id}`}>
              <circle cx={p.x} cy={p.y} r={selected ? 6 : 4.5} fill={selected ? '#2878A8' : '#FFFFFF'} stroke="#2878A8" strokeWidth="2.5" />
              <text x={p.x} y={p.y - 11} textAnchor="middle" fill="#1F628B" fontSize="11" fontWeight="700">{p.val.toFixed(2)} cm³</text>
            </g>
          )
        })}
        {depPts.map(p => {
          const selected = p.scan.id === scanAId || p.scan.id === scanBId
          return (
            <g key={`d-${p.scan.id}`}>
              <circle cx={p.x} cy={p.y} r={selected ? 6 : 4.5} fill={selected ? '#176B61' : '#FFFFFF'} stroke="#176B61" strokeWidth="2.5" />
              <text x={p.x} y={p.y + 18} textAnchor="middle" fill="#176B61" fontSize="11" fontWeight="700">{p.val.toFixed(1)} mm</text>
            </g>
          )
        })}
        {scans.map((s, i) => {
          const x = scans.length === 1 ? width / 2 : padX + i * stepX
          const tag = s.id === scanAId && s.id === scanBId ? ' (A/B)' : s.id === scanAId ? ' (A)' : s.id === scanBId ? ' (B)' : ''
          return (
            <text key={s.id} x={x} y="180" textAnchor="middle" fill={tag ? '#152522' : '#687874'} fontSize="12" fontWeight={tag ? '700' : '500'}>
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
                {TISSUES.map(t => <span key={t.key} style={{ width: `${scan.tissue![t.key]}%`, background: t.color }} title={`${t.label}: ${scan.tissue![t.key]}%`} />)}
              </div>
              <div className="long-tissue-rows">
                {TISSUES.map(t => {
                  const val = scan.tissue![t.key]
                  const prev = compareTo?.tissue?.[t.key]
                  const delta = prev != null ? Number((val - prev).toFixed(1)) : null
                  return (
                    <div className="long-tissue-row" key={t.key}>
                      <span className="long-tissue-name"><i style={{ background: t.color }} />{t.label}</span>
                      <span className="tabular long-tissue-val">
                        <strong>{val}%</strong>
                        {delta != null && delta !== 0 && <span className="muted"> ({delta > 0 ? '+' : ''}{delta}%)</span>}
                      </span>
                    </div>
                  )
                })}
              </div>
              <p className="helper" style={{ marginTop: '8px' }}>Wound fraction of box: <strong>{scan.tissue.wound_fraction_of_box}%</strong></p>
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
