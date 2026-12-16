'use client'
import { useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { scanUrls } from '@/lib/api'
import { assessmentDate, comparisonCsv, formatMeasurement, measurementDelta, measurementRows, measurementValue, selectPair } from '@/lib/longitudinal.mjs'
import ReviewViewport from './ReviewViewport'
import TissueSelection from '../tissue/[scanId]/TissueSelection'
import styles from './longitudinal.module.css'
import { reviewHref, standaloneHref } from '@/lib/scanNavigation.mjs'

const subscribeNarrow = (callback) => {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const mq = window.matchMedia('(max-width: 760px)')
  mq.addEventListener('change', callback)
  return () => mq.removeEventListener('change', callback)
}
const getNarrowSnapshot = () => (
  typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 760px)').matches : false
)
const getServerNarrowSnapshot = () => false

const date = value => value ? new Date(value).toLocaleString() : 'Date unavailable'
const calibrated = scan => scan.scale_calibrated ?? scan.measurements?.scale_calibrated
const tissues = [['granulation', 'Granulation', '#10B981'], ['fibrin', 'Fibrin', '#F59E0B'], ['callus', 'Callus', '#3B82F6']]

export function ReviewContent({ patient, scans, preferredScanId = '', baselineId = '', initialView = '', onTissueSaved, woundId }) {
  const [pair, setPair] = useState(() => {
    const selected = selectPair(scans, preferredScanId)
    if (baselineId !== selected.b && scans.some(s => s.id === baselineId)) selected.a = baselineId
    return selected
  })
  const [viewMode, setViewMode] = useState(['side', '3d'].includes(initialView) ? initialView : scans.length > 1 ? 'side' : '3d')
  const [mobileVisit, setMobileVisit] = useState('b')
  const [showTissue, setShowTissue] = useState(false)
  const isCompactViewport = useSyncExternalStore(subscribeNarrow, getNarrowSnapshot, getServerNarrowSnapshot)
  const fallback = selectPair(scans, preferredScanId)
  const b = scans.find(s => s.id === pair.b) || scans.find(s => s.id === fallback.b)
  const a = scans.find(s => s.id === pair.a && s.id !== b?.id) || scans.find(s => s.id === fallback.a && s.id !== b?.id)
  const label = scan => scan ? `Visit ${scans.findIndex(s => s.id === scan.id) + 1}` : 'No baseline'
  const returnTo = reviewHref(patient.id, b?.id, a?.id, viewMode, woundId)
  // Save this visit's selection before leaving, so browser Back also restores it.
  const rememberReview = () => window.history.replaceState(null, '', returnTo)
  const selectCurrent = id => {
    setPair({ b: id, a: id === a?.id ? b?.id || '' : a?.id || '' })
    setShowTissue(false)
  }
  const analyse = scan => {
    selectCurrent(scan.id)
    setViewMode('3d')
    setShowTissue(true)
  }
  const exportSummary = () => {
    if (!a) return
    const url = URL.createObjectURL(new Blob([comparisonCsv(patient, a, b)], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `wound-comparison-${b.id}.csv`
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  if (!b) return <section className="analysis-card empty">
    <strong>No completed scans</strong><p>Upload a video, then wait for reconstruction to finish.</p>
    <p>Patients can upload a recording from their portal after receiving a clinic-issued access code.</p>
    <Link href="/admin?tab=patients" className="btn btn-primary">Manage patient access</Link>
  </section>

  return <div className={styles.review}>
    <section className="timeline-bar">
      <div className="timeline-track">
        {scans.map((scan, index) => <div className="timeline-stop" key={scan.id}>
          {index > 0 && <div className="timeline-line" />}
          <button className={`timeline-node ${[a?.id, b.id].includes(scan.id) ? 'selected' : ''}`} onClick={() => selectCurrent(scan.id)} title={`Review visit ${index + 1}`}>
            <span className="timeline-number">{index + 1}</span>
          </button>
          <div className="timeline-meta">
            <strong>Visit {index + 1}{index === 0 ? ' · First scan' : ''}</strong>
            <span>{date(assessmentDate(scan))}</span>
            <span>{scan.frames_registered ?? '—'} / {scan.frames_extracted ?? '—'} frames registered</span>
            <div><span className={`mini-status ${calibrated(scan) ? 'calibrated' : 'uncalibrated'}`}>{calibrated(scan) ? 'Calibrated' : 'Uncalibrated'}</span>
              <span className="rate">{scan.registration_rate == null ? 'Quality unavailable' : `${scan.registration_rate}% registered`}</span></div>
          </div>
        </div>)}
      </div>
      <div className="scan-selectors">
        <label><span>Baseline / Previous Scan</span><select aria-label="Baseline scan" value={a?.id || ''} disabled={!a} onChange={e => setPair({ a: e.target.value, b: b.id })}>
          {!a && <option value="">Second scan needed</option>}
          {scans.filter(s => s.id !== b.id).map(s => <option key={s.id} value={s.id}>{label(s)} · {date(assessmentDate(s))}</option>)}
        </select></label>
        <button className="swap-button" aria-label="Swap selected scans" disabled={!a} onClick={() => { setPair({ a: b.id, b: a.id }); setShowTissue(false) }}>⇄</button>
        <label><span>Current / Comparison Scan</span><select aria-label="Current scan" value={b.id} onChange={e => selectCurrent(e.target.value)}>
          {scans.map(s => <option key={s.id} value={s.id}>{label(s)} · {date(assessmentDate(s))}</option>)}
        </select></label>
      </div>
    </section>

    <section className="comparison-card">
      <div className="comparison-toolbar">
        <div className="view-tabs" role="tablist" aria-label="Comparison view">
          {[['side', 'Side by side'], ['3d', 'Single scan & tissue']].map(([mode, title]) =>
            <button key={mode} role="tab" aria-selected={viewMode === mode} className={viewMode === mode ? 'active' : ''} onClick={() => setViewMode(mode)}>{title}</button>)}
        </div><span className="toolbar-status">Real scan data · Views are not spatially registered</span>
      </div>
      <p className={styles.notice}>3D scans are independently centered. Physical measurements require valid calibration; reductions are not a healing determination.</p>
      {viewMode === 'side' && (
        isCompactViewport ? (
          <div>
            <div className={styles.mobileVisitTabs} role="tablist" aria-label="Select visit 3D view">
              <button
                type="button"
                role="tab"
                aria-selected={mobileVisit === 'a'}
                onClick={() => setMobileVisit('a')}
              >
                Scan A · {label(a)}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileVisit === 'b'}
                onClick={() => setMobileVisit('b')}
              >
                Scan B · {label(b)}
              </button>
            </div>
            <div className={styles.sideStage}>
              {mobileVisit === 'a' ? (
                a ? <ReviewViewport key={`a-${a.id}`} scanId={a.id} returnTo={returnTo} onLeave={rememberReview} label={`Scan A · ${label(a)}`} /> : <div className={styles.placeholder}>A second completed scan is needed for side-by-side review.</div>
              ) : (
                <ReviewViewport key={`b-${b.id}`} scanId={b.id} returnTo={returnTo} onLeave={rememberReview} label={`Scan B · ${label(b)}`} />
              )}
            </div>
          </div>
        ) : (
          <div className={styles.sideStage}>
            {a ? <ReviewViewport key={`a-${a.id}`} scanId={a.id} returnTo={returnTo} onLeave={rememberReview} label={`Scan A · ${label(a)}`} /> : <div className={styles.placeholder}>A second completed scan is needed for side-by-side review.</div>}
            <ReviewViewport key={`b-${b.id}`} scanId={b.id} returnTo={returnTo} onLeave={rememberReview} label={`Scan B · ${label(b)}`} />
          </div>
        )
      )}
      {viewMode === '3d' && <>
        <ReviewViewport key={b.id} scanId={b.id} returnTo={returnTo} onLeave={rememberReview} label={label(b)} />
        <div className={`${styles.notice} ${styles.actions}`}>
          <button className="btn btn-primary" onClick={() => setShowTissue(value => !value)}>{showTissue ? 'Close tissue editor' : 'Analyse tissue'}</button>
          <Link className="btn btn-secondary" onNavigate={rememberReview} href={standaloneHref('tissue', b.id, returnTo)}>Open standalone tissue analysis</Link>
          <a className="btn btn-secondary" href={scanUrls.reportPdf(b.id)}>Download Report PDF</a>
          <span>Tissue labels are analysed on a video frame, not projected onto the 3D model.</span>
        </div>
        {showTissue && <div className={styles.tissueEditor}>
          <TissueSelection key={b.id} scanId={b.id} embedded onResult={result => onTissueSaved?.(b.id, result)} />
        </div>}
      </>}
    </section>

    <div className="analysis-grid">
      <section className="analysis-card"><div className="analysis-header"><div><span className="section-kicker">Geometric comparison</span><h2>Measurement differences</h2></div></div>
        <div className="measurement-table"><div className="measurement-row measurement-head"><span>Metric</span><span>Scan A</span><span>Scan B</span><span>Apparent change</span></div>
          {measurementRows.map(({ key, label: title, unit }) => {
            const delta = measurementDelta(a, b, key)
            return <div className="measurement-row" key={key}><strong>{title}</strong>
              <span>{formatMeasurement(measurementValue(a, key), unit)}</span><span>{formatMeasurement(measurementValue(b, key), unit)}</span>
              <div className="delta-values">{delta ? <><span className={`delta delta-${delta.absolute > 0 ? 'increase' : delta.absolute < 0 ? 'decrease' : 'unchanged'}`}>{delta.absolute > 0 ? 'Increase: +' : delta.absolute < 0 ? 'Decrease: ' : 'No change: '}{formatMeasurement(delta.absolute, unit)}</span><span className="delta-percent">{delta.percent === null ? 'N/A %' : `${delta.percent > 0 ? '+' : ''}${delta.percent.toFixed(1)}%`}</span></> : 'Unavailable'}</div>
            </div>
          })}
        </div>
      </section>
    </div>

    <section className="analysis-card tissue-card"><div className="analysis-header"><div><span className="section-kicker">Tissue segmentation</span><h2>Tissue composition</h2></div>
      <div className="legend">{tissues.map(([key, title, color]) => <span key={key}><i style={{ background: color }} />{title}</span>)}</div></div>
      <div className="tissue-comparison">
        {[a, b].map((s, index) => <div className="tissue-column" key={s?.id || 'missing'}>
          <div className="tissue-column-title"><strong>{s ? label(s) : 'Baseline pending'}</strong><span>{s ? date(assessmentDate(s)) : ''}</span></div>
          {s?.tissue && !s.tissue.no_wound_detected && s.tissue.percentages ? <>
            {tissues.map(([key, title, color]) => {
              const value = s.tissue.percentages[key]
              return <div className="tissue-bar-row" key={key}><div className="tissue-bar-label"><span>{title}</span><strong>{value == null ? 'Unavailable' : `${value.toFixed(1)}%`}</strong></div><div className="tissue-track"><div style={{ width: `${Math.min(100, Math.max(0, value || 0))}%`, background: color }} /></div></div>
            })}
            <div className="coverage"><span>Wound fraction of box</span><strong>{s.tissue.wound_fraction_of_box == null ? 'Unavailable' : `${(s.tissue.wound_fraction_of_box * 100).toFixed(1)}%`}</strong></div>
          </> : <div className="tissue-empty"><span>—</span><strong>{s?.tissue?.no_wound_detected ? 'No wound detected in selection' : 'Tissue analysis not available'}</strong><p>{s ? 'Select the wound area to analyse this scan.' : 'Add a second scan to compare tissue composition.'}</p></div>}
          {s && <button className="btn btn-secondary" style={{ marginTop: 12 }} onClick={() => analyse(s)}>Analyse tissue · Scan {index === 0 ? 'A' : 'B'}</button>}
        </div>)}
      </div>
    </section>
    <footer className="clinical-footer"><div className="disclaimer"><strong>Clinical decision-support prototype</strong><p>Automated measurements and tissue breakdowns are not a diagnosis or guaranteed biological healing claim. Confirm interpretations with clinical assessment.</p></div>
      <button className="export-button" disabled={!a} title={!a ? 'A second completed scan is needed' : 'Download actual measurements and saved tissue results'} onClick={exportSummary}>Export Comparison Summary <span>CSV</span></button>
    </footer>
  </div>
}
