'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { readScopedForm, completeScopedForm } from '@/lib/scopedForm.mjs'
import { PatientReview } from './LongitudinalReview'
import Navbar from '../components/Navbar'
import { Icon } from '../components/Icons'
import useLongitudinal, {
  formatShortDate,
  type MetricStatPoint,
  type WoundMeasurements,
} from './useLongitudinal'
import styles from './classic.module.css'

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
  const data = useLongitudinal()
  const params = useSearchParams()
  const context = JSON.stringify([params.toString(), data.selectedPatientId, data.selectedWoundId])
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

  const activePatient = data.patients.find(p => p.id === data.selectedPatientId) || null
  const activeWound = data.wounds.find(w => w.id === data.selectedWoundId) || null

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

  const headerName = activePatient?.name || 'No patient selected'
  const headerSub = `${activePatient?.patient_code || '—'} · ${activeWound?.label || 'No wound selected'}`
  const initials = headerName.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || 'WS'

  return (
    <>
      <Navbar />
      <main className={styles.page}>
        <div className="longitudinal-container">
          <header className="long-header">
            <div>
              <div className="long-eyebrow">Longitudinal wound monitoring</div>
              <h1>Scan comparison</h1>
            </div>
            <div className="long-header-right">
              <div className="patient-chip">
                <span className="patient-avatar">{initials}</span>
                <div>
                  <strong>{headerName}</strong>
                  <span>{headerSub}</span>
                </div>
              </div>
            </div>
          </header>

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

          {
            data.loading ? <div className="empty" role="status">Loading wound records…</div> :
            activePatient ? <>
              {!data.selectedWoundId && <div className="notice notice-warning" style={{ marginBottom: 16 }}>Unassigned scans — create/select a wound and assign visits above to track one wound site over time. These scans have not been grouped automatically.</div>}
              <PatientReview key={activePatient.id + ':' + data.selectedWoundId} patient={activePatient}
                woundId={data.selectedWoundId} preferredScanId={data.preferredScanId} history={data.reviewHistory} onTissueSaved={data.refreshResults} />
            </> : !data.loadError && <section className="card empty"><strong>No patients registered</strong><Link href="/admin?tab=register" className="btn btn-primary">Register a patient</Link></section>
          }

              {data.summary && (
                <details className={styles.supplement}>
                  <summary>Statistical summary</summary>
                <section className="card" style={{ marginBottom: '16px' }} aria-label="Longitudinal statistical summary">
                  <div className="card-header">
                    <div>
                      <h2 className="card-title">Statistical summary</h2>
                      <span className="card-subtitle">
                        {data.summary.counts.eligible_for_summary} of {data.summary.counts.total_assessments} visit(s) included ({data.summary.metric_basis === 'calibrated_only' ? 'calibrated only' : 'including uncalibrated'})
                      </span>
                    </div>
                    <span className="helper">Actual calibrated measurements only</span>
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
                        {METRICS.map(m => {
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
                </details>
              )}

          {data.selectedWoundId && (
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
