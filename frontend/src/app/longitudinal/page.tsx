'use client'

import { Suspense, useMemo, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import Navbar from '../components/Navbar'
import { Icon } from '../components/Icons'
import { scanUrls } from '@/lib/api'
import { assessmentDate, formatMeasurement, measurementValue } from '@/lib/longitudinal.mjs'
import { standaloneHref } from '@/lib/scanNavigation.mjs'
import { PatientReview } from './LongitudinalReview'
import MetricTrendChart from './MetricTrendChart'
import useLongitudinal, { formatShortDate, type ApiAssessment, type PatientRecord } from './useLongitudinal'
import styles from './classic.module.css'

const METRICS = [
  { key: 'volume_cm3', label: 'Volume', unit: 'cm³' },
  { key: 'surface_area_cm2', label: 'Surface area', unit: 'cm²' },
  { key: 'max_depth_mm', label: 'Maximum depth', unit: 'mm' },
]

function scanMeasurements(assessment: ApiAssessment) {
  return {
    measurements: assessment?.measurements
      ? { ...assessment.measurements, scale_calibrated: assessment.scale_calibrated }
      : null,
  }
}

function localDate(value: string | Date = new Date()) {
  const date = new Date(value)
  return date.toISOString().slice(0, 10)
}

function rangeEndingAtLatest(assessments: ApiAssessment[], days: number) {
  const latest = assessments.filter(item => item.status === 'rendered').at(-1)
  const end = latest ? new Date(assessmentDate(latest)) : new Date()
  const start = new Date(end)
  start.setUTCDate(start.getUTCDate() - days)
  return { start: localDate(start), end: localDate(end) }
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback
}

function PatientSearch({ patients, selectedPatientId, disabled, onSelect }: {
  patients: PatientRecord[]
  selectedPatientId: string
  disabled: boolean
  onSelect: (patientId: string) => void
}) {
  const selected = patients.find(item => item.id === selectedPatientId)
  const selectedLabel = selected ? `${selected.name} (${selected.patient_code})` : ''
  const [query, setQuery] = useState(selectedLabel)
  const options = patients.map(item => ({
    id: item.id,
    label: `${item.name} (${item.patient_code})`,
  }))

  return <label className="long-select-field">
    <span>Patient</span>
    <input
      className="select"
      type="text"
      aria-label="Patient"
      aria-autocomplete="list"
      list="patient-search-options"
      value={query}
      placeholder={patients.length ? 'Search patients...' : 'No registered patients yet'}
      disabled={disabled}
      onChange={event => {
        const nextQuery = event.target.value
        setQuery(nextQuery)
        const match = options.find(option => option.label === nextQuery)
        if (match) onSelect(match.id)
      }}
      onBlur={() => setQuery(selectedLabel)}
    />
    <datalist id="patient-search-options">
      {options.map(option => <option key={option.id} value={option.label} />)}
    </datalist>
  </label>
}

export default function LongitudinalPage() {
  return <Suspense fallback={<div className="empty" role="status">Loading wound progress…</div>}>
    <LongitudinalContent />
  </Suspense>
}

function LongitudinalContent() {
  const data = useLongitudinal()
  const params = useSearchParams()
  const [tab, setTab] = useState<'overview' | 'compare'>('overview')
  const [metric, setMetric] = useState('volume_cm3')
  const [detailScanId, setDetailScanId] = useState('')
  const [showNewWound, setShowNewWound] = useState(false)
  const [woundLabel, setWoundLabel] = useState('')
  const [woundLocation, setWoundLocation] = useState('')
  const [editingWoundLabel, setEditingWoundLabel] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [showObservationForm, setShowObservationForm] = useState(false)
  const [observationType, setObservationType] = useState<'individual_scan' | 'assessment_period'>('individual_scan')
  const [observationScanId, setObservationScanId] = useState('')
  const [observationText, setObservationText] = useState('')
  const [period, setPeriod] = useState<{ start: string; end: string }>(() => ({ start: '', end: '' }))
  const [editingObservation, setEditingObservation] = useState<{ id: string; text: string } | null>(null)
  const assessments = data.assessments
  const completedScans = assessments.filter(item => item.status === 'rendered')
  const patient = data.patients.find(item => item.id === data.selectedPatientId) || null
  const wound = data.wounds.find(item => item.id === data.selectedWoundId) || null
  const historyScans = data.reviewHistory?.scans || []
  const selectedScan = assessments.find(item => item.scan_id === detailScanId)

  const periodScans = useMemo(() => assessments.filter(item => {
    if (item.status !== 'rendered' || !period.start || !period.end) return false
    const scanDate = localDate(assessmentDate(item))
    return scanDate >= period.start && scanDate <= period.end
  }), [assessments, period])

  const volumeSummary = data.summary?.metrics?.volume_cm3
  const initialVolume = volumeSummary?.initial?.value ?? null
  const latestVolume = volumeSummary?.latest?.value ?? null
  const volumeChange = initialVolume !== null && latestVolume !== null && initialVolume !== 0
    ? ((latestVolume - initialVolume) / initialVolume) * 100
    : null
  const returnTo = `/longitudinal?${new URLSearchParams({ patient: data.selectedPatientId, wound: data.selectedWoundId })}`

  const setPeriodDays = (days: number) => setPeriod(rangeEndingAtLatest(assessments, days))
  const submitWound = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!woundLabel.trim() || busy) return
    setBusy(true)
    setNotice(null)
    try {
      const created = await data.createWound(woundLabel, woundLocation)
      setWoundLabel('')
      setWoundLocation('')
      setShowNewWound(false)
      setNotice({ text: `Created wound "${created.label}".`, error: false })
    } catch (error) {
      if (!data.handleAuthError(error, 'Could not create wound.')) {
        setNotice({ text: getErrorMessage(error, 'Could not create wound.'), error: true })
      }
    } finally {
      setBusy(false)
    }
  }

  const saveWoundLabel = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingWoundLabel?.trim() || busy) return
    setBusy(true)
    setNotice(null)
    try {
      await data.updateWound(editingWoundLabel.trim())
      setEditingWoundLabel(null)
      setNotice({ text: 'Tracked wound name updated.', error: false })
    } catch (error) {
      if (!data.handleAuthError(error, 'Could not update wound name.')) {
        setNotice({ text: getErrorMessage(error, 'Could not update wound name.'), error: true })
      }
    } finally {
      setBusy(false)
    }
  }

  const assignScan = async (scanId: string) => {
    setNotice(null)
    try {
      await data.linkScan(scanId)
      setNotice({ text: 'Scan assigned to this wound.', error: false })
    } catch (error) {
      if (!data.handleAuthError(error, 'Could not assign scan.')) {
        setNotice({ text: getErrorMessage(error, 'Could not assign scan.'), error: true })
      }
    }
  }

  const unassignScan = async (scanId: string, scanLabel: string) => {
    if (!wound || !window.confirm(
      `Remove ${scanLabel} from "${wound.label}"? The scan and its measurements will be kept as unassigned.`
    )) return
    setBusy(true)
    setNotice(null)
    try {
      await data.unassignScan(scanId)
      setNotice({ text: `${scanLabel} is now unassigned. Its scan data was kept.`, error: false })
    } catch (error) {
      if (!data.handleAuthError(error, 'Could not unassign scan.')) {
        setNotice({ text: getErrorMessage(error, 'Could not unassign scan.'), error: true })
      }
    } finally {
      setBusy(false)
    }
  }

  const deleteWound = async () => {
    if (!wound || busy || !window.confirm(
      `Delete the "${wound.label}" track? Its scans will become unassigned, and its clinical notes will be retained.`
    )) return
    setBusy(true)
    setNotice(null)
    try {
      await data.deleteWound()
      setEditingWoundLabel(null)
      setNotice({ text: `Deleted the "${wound.label}" track. Its scans are now unassigned.`, error: false })
    } catch (error) {
      if (!data.handleAuthError(error, 'Could not delete wound track.')) {
        setNotice({ text: getErrorMessage(error, 'Could not delete wound track.'), error: true })
      }
    } finally {
      setBusy(false)
    }
  }

  const saveObservation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!observationText.trim() || busy) return
    setBusy(true)
    setNotice(null)
    try {
      const payload = observationType === 'individual_scan'
        ? { observationText, observationType, scanId: observationScanId }
        : { observationText, observationType, startDate: period.start, endDate: period.end }
      await data.addObservation(payload)
      setObservationText('')
      setShowObservationForm(false)
      setNotice({ text: 'Observation saved.', error: false })
    } catch (error) {
      if (!data.handleAuthError(error, 'Could not save observation.')) {
        setNotice({ text: getErrorMessage(error, 'Could not save observation.'), error: true })
      }
    } finally {
      setBusy(false)
    }
  }

  const editObservation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingObservation || !editingObservation.text.trim() || busy) return
    setBusy(true)
    setNotice(null)
    try {
      await data.updateObservation(editingObservation.id, editingObservation.text)
      setEditingObservation(null)
      setNotice({ text: 'Observation updated; its previous version is retained.', error: false })
    } catch (error) {
      if (!data.handleAuthError(error, 'Could not update observation.')) {
        setNotice({ text: getErrorMessage(error, 'Could not update observation.'), error: true })
      }
    } finally {
      setBusy(false)
    }
  }

  const headerName = patient?.name || 'No patient selected'
  const initials = headerName.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]?.toUpperCase() || '').join('') || 'WS'

  return <>
    <Navbar />
    <main className={styles.page}>
      <div className="longitudinal-container">
        <header className="long-header">
          <div>
            <div className="long-eyebrow">Longitudinal wound monitoring</div>
            <h1>{wound?.label || 'Wound progress'}</h1>
          </div>
          {patient && <div className="long-header-right">
            <div className="patient-chip">
              <span className="patient-avatar">{initials}</span>
              <div><strong>{patient.name}</strong><span>{patient.patient_code}</span></div>
            </div>
          </div>}
        </header>

        {data.loadError && <div className="notice notice-error" role="alert">
          <span>{data.loadError}</span>
          <button type="button" className="btn btn-secondary" onClick={data.refresh}>Retry</button>
        </div>}
        {notice && <div className={`notice ${notice.error ? 'notice-error' : 'notice-success'}`} role="status">{notice.text}</div>}

        <section className="card long-selector-card" aria-label="Select patient and tracked wound">
          <div className="selection-row">
            <PatientSearch
              key={`${data.selectedPatientId}:${patient?.name || ''}:${patient?.patient_code || ''}`}
              patients={data.patients}
              selectedPatientId={data.selectedPatientId}
              disabled={data.loading || data.patients.length === 0}
              onSelect={patientId => { setDetailScanId(''); data.selectPatient(patientId) }}
            />
            <label className="long-select-field">
              <span>Tracked wound</span>
              <select className="select" value={data.selectedWoundId}
                onChange={event => { setDetailScanId(''); setEditingWoundLabel(null); data.selectWound(event.target.value) }}
                disabled={!data.selectedPatientId || data.wounds.length === 0}>
                <option value="">Unassigned scans</option>
                {data.wounds.map(item => <option key={item.id} value={item.id}>
                  {item.label}
                </option>)}
              </select>
            </label>
            <div className="track-actions">
              <button type="button" className="btn btn-secondary" disabled={!data.selectedPatientId || busy}
                onClick={() => setShowNewWound(value => !value)}>
                {showNewWound ? 'Cancel' : '＋ New wound'}
              </button>
              {wound && <>
                <button type="button" className="btn btn-secondary" disabled={busy}
                  onClick={() => setEditingWoundLabel(wound.label)}>
                  Edit name
                </button>
                <button type="button" className="btn btn-danger" disabled={busy} onClick={deleteWound}>
                  Delete track
                </button>
              </>}
              <button type="button" className="btn btn-secondary" onClick={data.refresh} disabled={data.loading || busy}>
                <Icon name="refresh" size={15} /> Refresh
              </button>
            </div>
          </div>
          {showNewWound && <form className="new-wound-form" onSubmit={submitWound}>
            <input className="input" placeholder="Wound label" value={woundLabel}
              onChange={event => setWoundLabel(event.target.value)} minLength={2} required />
            <input className="input" placeholder="Anatomical location (optional)" value={woundLocation}
              onChange={event => setWoundLocation(event.target.value)} />
            <button type="submit" className="btn btn-primary" disabled={busy || woundLabel.trim().length < 2}>
              {busy ? 'Saving…' : 'Create wound'}
            </button>
          </form>}
          {editingWoundLabel !== null && <form className="new-wound-form edit-wound-form" onSubmit={saveWoundLabel}>
            <label className="long-select-field">
              <span>Tracked wound name</span>
              <input className="input" value={editingWoundLabel}
                onChange={event => setEditingWoundLabel(event.target.value)} minLength={2} maxLength={120} required />
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy || editingWoundLabel.trim().length < 2}>
              {busy ? 'Saving…' : 'Save name'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditingWoundLabel(null)} disabled={busy}>
              Cancel
            </button>
          </form>}
          {data.selectedWoundId && data.unassignedScans.length > 0 && <div className="unassigned-row">
            <span>{data.unassignedScans.length} unassigned scan{data.unassignedScans.length === 1 ? '' : 's'} for this patient</span>
            {data.unassignedScans.map(scan => <button key={scan.scan_id} type="button" className="btn btn-secondary"
              onClick={() => assignScan(scan.scan_id)}>
              Assign {scan.video_filename} · {formatShortDate(scan.assessment_date)}
            </button>)}
          </div>}
        </section>

        {data.loading ? <div className="empty" role="status">Loading wound records…</div> : patient ? <>
          {!data.selectedWoundId ? <section className="empty" aria-live="polite">
            <strong>Choose a tracked wound to view its progress.</strong>
            <p>Unassigned scans are not grouped automatically, so measurements from different sites are never combined.</p>
          </section> : <>
            <div className="monitor-tabs" role="tablist" aria-label="Longitudinal monitoring views">
              <button type="button" role="tab" aria-selected={tab === 'overview'} onClick={() => setTab('overview')}>Overview</button>
              <button type="button" role="tab" aria-selected={tab === 'compare'} onClick={() => setTab('compare')}>Compare scans</button>
            </div>

            {tab === 'overview' ? <div role="tabpanel" aria-label="Overview">
              <section className="summary-grid" aria-label="Wound summary">
                <article className="summary-item">
                  <span>Initial volume</span><strong>{formatMeasurement(initialVolume, 'cm³')}</strong>
                  <small>{volumeSummary?.initial ? formatShortDate(volumeSummary.initial.assessment_date) : 'No valid measurement'}</small>
                </article>
                <article className="summary-item">
                  <span>Latest volume</span><strong>{formatMeasurement(latestVolume, 'cm³')}</strong>
                  <small>{volumeSummary?.latest ? formatShortDate(volumeSummary.latest.assessment_date) : 'No valid measurement'}</small>
                </article>
                <article className="summary-item">
                  <span>Overall volume change</span>
                  <strong>{volumeChange === null ? 'Unavailable' : `${volumeChange > 0 ? '+' : ''}${volumeChange.toFixed(1)}%`}</strong>
                  <small>Observed geometric difference; not a healing determination</small>
                </article>
                <article className="summary-item">
                  <span>Completed scans</span><strong>{completedScans.length}</strong>
                  <small>{data.summary?.counts?.calibrated_assessments ?? 0} calibrated</small>
                </article>
              </section>

              <section className="overview-section" aria-label="Wound progression">
                <div className="section-heading">
                  <div><h2>Wound progression</h2><p>Change in calibrated measurements across completed scans</p></div>
                  <label className="metric-switch"><span>Measure</span>
                    <select className="select" value={metric} onChange={event => setMetric(event.target.value)}>
                      {METRICS.map(item => <option key={item.key} value={item.key}>{item.label} ({item.unit})</option>)}
                    </select>
                  </label>
                </div>
                <MetricTrendChart scans={historyScans} metric={metric} selectedScanId={detailScanId}
                  onSelectScan={setDetailScanId} />
              </section>

              <section className="overview-section scan-history" aria-label="Scan history">
                <div className="section-heading"><div><h2>Scan history</h2><p>{assessments.length} scans · newest first</p></div></div>
                {assessments.length === 0 ? <p className="empty">No scans are linked to this wound yet.</p> :
                  <ol>{[...assessments].reverse().map(assessment => {
                    const current = assessment.status === 'rendered'
                      ? measurementValue(scanMeasurements(assessment), 'volume_cm3')
                      : null
                    const previous = assessments.slice(0, assessments.indexOf(assessment))
                      .filter(item => item.status === 'rendered')
                      .reverse()
                      .map(item => measurementValue(scanMeasurements(item), 'volume_cm3'))
                      .find(value => value !== null)
                    const change = current !== null && previous !== undefined && previous !== null && previous !== 0
                      ? ((current - previous) / previous) * 100
                      : null
                    return <li key={assessment.scan_id}>
                      <button type="button" className="history-main" onClick={() => setDetailScanId(assessment.scan_id)}>
                        <strong>Scan {assessment.visit_number}</strong>
                        <span>{formatShortDate(assessment.assessment_date)}</span>
                      </button>
                      <span className="history-measurement">{formatMeasurement(current, 'cm³')}</span>
                      <span className="history-change">{change === null ? 'Change unavailable' : `${change > 0 ? '+' : ''}${change.toFixed(1)}% vs previous valid scan`}</span>
                      <span className={`history-status ${assessment.status === 'rendered' ? 'complete' : ''}`}>
                        {assessment.status === 'rendered' ? 'Completed' : assessment.status}
                        {' · '}{assessment.scale_calibrated ? 'Calibrated' : 'Uncalibrated'}
                      </span>
                      <button type="button" className="history-detail" onClick={() => setDetailScanId(assessment.scan_id)}>Details</button>
                      <button type="button" className="history-unassign" disabled={busy}
                        onClick={() => unassignScan(assessment.scan_id, `Scan ${assessment.visit_number}`)}>
                        Unassign
                      </button>
                    </li>
                  })}</ol>}
                {selectedScan && <div className="scan-detail-panel" aria-live="polite">
                  <div><strong>Scan {selectedScan.visit_number} · {formatShortDate(selectedScan.assessment_date)}</strong>
                    <span>{selectedScan.calibration_status === 'calibrated' ? 'Calibrated' : 'Physical measurements unavailable — uncalibrated'}</span>
                  </div>
                  <p>Volume {formatMeasurement(measurementValue(scanMeasurements(selectedScan), 'volume_cm3'), 'cm³')}
                    {' · '}Surface area {formatMeasurement(measurementValue(scanMeasurements(selectedScan), 'surface_area_cm2'), 'cm²')}
                    {' · '}Maximum depth {formatMeasurement(measurementValue(scanMeasurements(selectedScan), 'max_depth_mm'), 'mm')}</p>
                  {selectedScan.status === 'rendered' ? <div className="scan-detail-actions">
                    <Link className="btn btn-secondary" href={standaloneHref('viewer', selectedScan.scan_id, returnTo)}>Open 3D scan</Link>
                    <Link className="btn btn-secondary" href={standaloneHref('tissue', selectedScan.scan_id, returnTo)}>Tissue composition</Link>
                    <a className="btn btn-secondary" href={scanUrls.reportPdf(selectedScan.scan_id)}>Scan report</a>
                  </div> : <span>Detailed results are available after scan processing completes.</span>}
                </div>}
              </section>

              <section className="overview-section observation-section" aria-label="Clinical observations">
                <div className="section-heading">
                  <div><h2>Clinical observations</h2><p>Optional notes linked to a scan or an assessment period</p></div>
                  {wound && <button type="button" className="btn btn-primary" onClick={() => {
                    setShowObservationForm(value => !value)
                    setObservationType('individual_scan')
                  }}>{showObservationForm ? 'Cancel' : '＋ Add observation'}</button>}
                </div>
                {showObservationForm && <form className="observation-form" onSubmit={saveObservation}>
                  <label className="long-select-field"><span>Observation type</span>
                    <select className="select" value={observationType} onChange={event => setObservationType(
                      event.target.value === 'assessment_period' ? 'assessment_period' : 'individual_scan'
                    )}>
                      <option value="individual_scan">Individual scan</option>
                      <option value="assessment_period">Assessment period</option>
                    </select>
                  </label>
                  {observationType === 'individual_scan' ? <label className="long-select-field">
                    <span>Scan</span><select className="select" value={observationScanId} required
                      onChange={event => setObservationScanId(event.target.value)}>
                      <option value="">Select completed scan</option>
                      {completedScans.map(item => <option key={item.scan_id} value={item.scan_id}>
                        Scan {item.visit_number} · {formatShortDate(item.assessment_date)}
                      </option>)}
                    </select>
                  </label> : <>
                    <div className="period-controls">
                      <div className="period-presets">
                        <button type="button" className="btn btn-secondary" onClick={() => setPeriodDays(7)}>Weekly</button>
                        <button type="button" className="btn btn-secondary" onClick={() => setPeriodDays(30)}>Monthly</button>
                        <button type="button" className="btn btn-secondary" onClick={() => setPeriod({ start: '', end: '' })}>Custom</button>
                      </div>
                      <label className="long-select-field"><span>Start date</span><input className="input" type="date" required value={period.start}
                        onChange={event => setPeriod(current => ({ ...current, start: event.target.value }))} /></label>
                      <label className="long-select-field"><span>End date</span><input className="input" type="date" required value={period.end}
                        onChange={event => setPeriod(current => ({ ...current, end: event.target.value }))} /></label>
                    </div>
                    <div className="period-preview">
                      <strong>{periodScans.length} completed scan{periodScans.length === 1 ? '' : 's'} included</strong>
                      {periodScans.length > 0 ? <ul>{periodScans.map(item => {
                        const value = measurementValue(scanMeasurements(item), 'volume_cm3')
                        return <li key={item.scan_id}>Scan {item.visit_number} · {formatShortDate(item.assessment_date)}
                          {' · '}Volume {formatMeasurement(value, 'cm³')}</li>
                      })}</ul> : <span>Choose a date range that includes completed scans.</span>}
                    </div>
                  </>}
                  <textarea className="input" rows={3} maxLength={2000} required
                    placeholder="Clinical findings, wound appearance, exudate, peri-wound skin, or care plan…"
                    value={observationText} onChange={event => setObservationText(event.target.value)} />
                  <button type="submit" className="btn btn-primary" disabled={busy || !observationText.trim() ||
                    (observationType === 'assessment_period' && periodScans.length === 0)}>
                    {busy ? 'Saving…' : 'Save observation'}
                  </button>
                </form>}
                {data.observations.length === 0 ? <p className="empty">No clinical observations recorded for this wound.</p> :
                  <div className="observation-list">{data.observations.map(observation => {
                    const linked = observation.scan_ids.map(id => assessments.find(item => item.scan_id === id))
                      .filter((item): item is ApiAssessment => Boolean(item))
                    const typeLabel = observation.observation_type === 'assessment_period'
                      ? `Assessment period · ${observation.start_date} – ${observation.end_date}`
                      : observation.observation_type === 'individual_scan' ? 'Individual scan' : 'Wound observation'
                    return <article className="observation-item" key={observation.id}>
                      <div className="observation-meta">
                        <strong>{observation.doctor_name || 'Clinician'}</strong>
                        <span>{formatShortDate(observation.observed_at)} · {typeLabel}</span>
                      </div>
                      {editingObservation?.id === observation.id ? <form onSubmit={editObservation}>
                        <textarea className="input" rows={3} maxLength={2000} required value={editingObservation.text}
                          onChange={event => setEditingObservation(current => current ? { ...current, text: event.target.value } : current)} />
                        <button className="btn btn-primary" type="submit" disabled={busy || !editingObservation.text.trim()}>Save edit</button>
                        <button className="btn btn-secondary" type="button" onClick={() => setEditingObservation(null)}>Cancel</button>
                      </form> : <p>{observation.observation_text}</p>}
                      {linked.length > 0 && <span className="observation-scans">
                        Scans: {linked.map(item => `Scan ${item.visit_number} (${formatShortDate(item.assessment_date)})`).join(', ')}
                      </span>}
                      <div className="observation-footer">
                        {observation.can_edit && editingObservation?.id !== observation.id &&
                          <button type="button" className="text-button" onClick={() => setEditingObservation({ id: observation.id, text: observation.observation_text })}>Edit</button>}
                        {observation.revisions?.length > 0 && <details>
                          <summary>Revision history ({observation.revisions.length})</summary>
                          {observation.revisions.map(revision => <p key={revision.id}>
                            <span>{revision.doctor_name || 'Clinician'} · {formatShortDate(revision.revised_at)}</span>
                            {revision.observation_text}
                          </p>)}
                        </details>}
                      </div>
                    </article>
                  })}</div>}
              </section>
            </div> : <div role="tabpanel" aria-label="Compare scans">
              {wound && data.reviewHistory ? <PatientReview key={`${patient.id}:${wound.id}:${params.toString()}`}
                patient={patient} woundId={wound.id} preferredScanId={data.preferredScanId}
                history={data.reviewHistory} onTissueSaved={data.refreshResults} /> :
                <div className="empty" role="status">Loading scans for this wound…</div>}
            </div>}
          </>}
        </> : !data.loadError && <section className="card empty">
          <strong>No patients registered</strong>
          <Link href="/admin?tab=register" className="btn btn-primary">Register a patient</Link>
        </section>}

        <footer className="long-disclaimer">
          <Icon name="shield" size={16} />
          <p><strong>Clinical decision support only:</strong> Geometric and tissue estimates are not a diagnosis or healing prediction. Confirm findings with bedside examination.</p>
        </footer>
      </div>
    </main>
  </>
}
