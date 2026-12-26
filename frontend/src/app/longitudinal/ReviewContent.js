'use client'
import { useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { scanUrls } from '@/lib/api'
import { TISSUE_LABELS } from '@/lib/theme'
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
const elapsedBetween = (first, second) => {
  const firstTime = Date.parse(assessmentDate(first))
  const secondTime = Date.parse(assessmentDate(second))
  if (!Number.isFinite(firstTime) || !Number.isFinite(secondTime)) return 'Time unavailable'

  const totalMinutes = Math.round(Math.abs(secondTime - firstTime) / 60000)
  if (totalMinutes < 60) return `${totalMinutes} min apart`
  const totalHours = Math.floor(totalMinutes / 60)
  if (totalHours < 24) return `${totalHours} hr${totalHours === 1 ? '' : 's'} apart`
  const days = Math.floor(totalHours / 24)
  const hours = totalHours % 24
  return hours
    ? `${days} day${days === 1 ? '' : 's'} ${hours} hr${hours === 1 ? '' : 's'} apart`
    : `${days} day${days === 1 ? '' : 's'} apart`
}
function ScanAutocomplete({ id, fieldLabel, ariaLabel, value, options, disabled, onSelect }) {
  const [query, setQuery] = useState(value)

  return <label>
    <span>{fieldLabel}</span>
    <input
      type="text"
      aria-label={ariaLabel}
      aria-autocomplete="list"
      list={id}
      value={query}
      placeholder="Search visits..."
      disabled={disabled}
      onChange={event => {
        const nextQuery = event.target.value
        setQuery(nextQuery)
        const option = options.find(item => item.label === nextQuery)
        if (option) onSelect(option.id)
      }}
      onBlur={() => setQuery(value)}
    />
    <datalist id={id}>
      {options.map(option => <option key={option.id} value={option.label} />)}
    </datalist>
  </label>
}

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
  const options = scans.map(scan => ({
    id: scan.id,
    label: `${label(scan)} · ${date(assessmentDate(scan))}`,
  }))
  const baselineOption = options.find(option => option.id === a?.id)
  const currentOption = options.find(option => option.id === b.id)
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
    <section className={styles.comparisonContext} aria-label="Selected scan comparison context">
      <div className={`scan-selectors ${styles.contextSelectors}`}>
        <ScanAutocomplete
          key={baselineOption?.label || ''}
          id="baseline-scan-options"
          fieldLabel="Baseline / Previous Scan"
          ariaLabel="Baseline scan"
          value={baselineOption?.label || ''}
          options={options.filter(option => option.id !== b.id)}
          disabled={!a}
          onSelect={id => setPair({ a: id, b: b.id })}
        />
        <button className="swap-button" aria-label="Swap selected scans" disabled={!a} onClick={() => { setPair({ a: b.id, b: a.id }); setShowTissue(false) }}>⇄</button>
        <ScanAutocomplete
          key={currentOption?.label || ''}
          id="current-scan-options"
          fieldLabel="Current / Comparison Scan"
          ariaLabel="Current scan"
          value={currentOption?.label || ''}
          options={options}
          disabled={false}
          onSelect={selectCurrent}
        />
      </div>
      <article className={styles.contextScan}>
        <span className={styles.contextKicker}>Baseline</span>
        <strong>{a ? label(a) : 'No baseline selected'}</strong>
        <span>{a ? date(assessmentDate(a)) : 'Select another visit to compare'}</span>
        {a && <span className={`${styles.contextCalibration} ${calibrated(a) ? styles.calibrated : styles.uncalibrated}`}>
          {calibrated(a) ? 'Calibrated' : 'Uncalibrated'}
        </span>}
      </article>
      <div className={styles.contextInterval} aria-live="polite">
        <span>{a ? elapsedBetween(a, b) : 'Choose a baseline to see the interval'}</span>
        {a && <span>between visits</span>}
      </div>
      <article className={styles.contextScan}>
        <span className={styles.contextKicker}>Current scan</span>
        <strong>{label(b)}</strong>
        <span>{date(assessmentDate(b))}</span>
        <span className={`${styles.contextCalibration} ${calibrated(b) ? styles.calibrated : styles.uncalibrated}`}>
          {calibrated(b) ? 'Calibrated' : 'Uncalibrated'}
        </span>
      </article>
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
        <p id="measurement-guide" className="result-guide comparison-guide">Changes are calculated from Scan A to Scan B. Unavailable means one or both scans lack a calibrated measurement.</p>
        <div className="measurement-table" role="table" aria-label="Measurement differences" aria-describedby="measurement-guide">
          <div className="measurement-row measurement-head" role="row"><span role="columnheader">Metric</span><span role="columnheader">Scan A</span><span role="columnheader">Scan B</span><span role="columnheader">Apparent change</span></div>
          {measurementRows.map(({ key, label: title, unit }) => {
            const delta = measurementDelta(a, b, key)
            return <div className="measurement-row" key={key} role="row"><strong role="rowheader">{title}</strong>
              <span role="cell">{formatMeasurement(measurementValue(a, key), unit)}</span><span role="cell">{formatMeasurement(measurementValue(b, key), unit)}</span>
              <div className="delta-values" role="cell">{delta ? <><span className={`delta delta-${delta.absolute > 0 ? 'increase' : delta.absolute < 0 ? 'decrease' : 'unchanged'}`}>{delta.absolute > 0 ? 'Increase: +' : delta.absolute < 0 ? 'Decrease: ' : 'No change: '}{formatMeasurement(delta.absolute, unit)}</span><span className="delta-percent">{delta.percent === null ? 'Percent unavailable' : `${delta.percent > 0 ? '+' : ''}${delta.percent.toFixed(1)}%`}</span></> : 'Unavailable'}</div>
            </div>
          })}
        </div>
      </section>
    </div>

    <section className="analysis-card tissue-card"><div className="analysis-header"><div><span className="section-kicker">Tissue segmentation</span><h2>Tissue composition</h2></div>
      <div className="legend" aria-label="Tissue color legend">{TISSUE_LABELS.map(({ key, label: title, color }) => <span key={key}><i className="tissue-swatch" style={{ background: color }} aria-hidden="true" />{title}</span>)}</div></div>
      <p className="result-guide comparison-guide">Shares are model estimates for each wound selection. Older analyses may lack a necrosis/eschar score. A score of 0% means the model did not identify that tissue.</p>
      <div className="tissue-comparison">
        {[a, b].map((s, index) => <div className="tissue-column" key={s?.id || 'missing'}>
          <div className="tissue-column-title"><strong>{s ? label(s) : 'Baseline pending'}</strong><span>{s ? date(assessmentDate(s)) : ''}</span></div>
          {s?.tissue && !s.tissue.no_wound_detected && s.tissue.percentages ? <>
            {TISSUE_LABELS.map(({ key, label: title, color }) => {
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
