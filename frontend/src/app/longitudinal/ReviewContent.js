'use client'
import { useState } from 'react'
import Link from 'next/link'
import { scanUrls } from '@/lib/api'
import { assessmentDate, comparisonCsv, formatMeasurement, measurementDelta, measurementRows, measurementValue, selectPair } from '@/lib/longitudinal.mjs'
import ReviewViewport from './ReviewViewport'
import TissueSelection from '../tissue/[scanId]/TissueSelection'
import styles from './longitudinal.module.css'
import { reviewHref, standaloneHref } from '@/lib/scanNavigation.mjs'

const date = value => value ? new Date(value).toLocaleString() : 'Date unavailable'
const tissues = [['granulation', 'Granulation', '#10B981'], ['fibrin', 'Fibrin', '#F59E0B'], ['callus', 'Callus', '#3B82F6']]

export function ReviewContent({ patient, scans, preferredScanId = '', baselineId = '', initialView = '', onTissueSaved, woundId }) {
  const [pair, setPair] = useState(() => {
    const selected = selectPair(scans, preferredScanId)
    if (baselineId !== selected.b && scans.some(s => s.id === baselineId)) selected.a = baselineId
    return selected
  })
  const [viewMode, setViewMode] = useState(['side', 'overlay', '3d'].includes(initialView) ? initialView : scans.length > 1 ? 'side' : '3d')
  const [showTissue, setShowTissue] = useState(false)
  const hasDemo = scans.some(s => s.measurements?.demo_preview?.synthetic === true)
  const [showDemo, setShowDemo] = useState(hasDemo)
  const demo = hasDemo && showDemo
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
    if (demo || !a) return
    const url = URL.createObjectURL(new Blob([comparisonCsv(patient, a, b)], { type: 'text/csv;charset=utf-8' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `wound-comparison-${b.id}.csv`
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  if (!b) return <section className="analysis-card empty">
    <strong>No completed scans</strong><p>Upload a video, then wait for reconstruction to finish.</p>
    <Link href={`/patient?patient=${encodeURIComponent(patient.id)}&tab=upload`} className="btn btn-primary">Upload a scan</Link>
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
            <div><span className={`mini-status ${scan.measurements?.scale_calibrated ? 'calibrated' : 'uncalibrated'}`}>{scan.measurements?.scale_calibrated ? 'Calibrated' : 'Uncalibrated'}</span>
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

    <div className="comparison-warning"><span className="warning-symbol">!</span><div>
      <strong>{a ? 'Interpret apparent changes with caution' : 'Your first scan is ready for review'}</strong>
      <p>{!a && 'A second completed scan is needed for comparison. '}3D views are independently centered and scaled for display, not spatially registered between visits. Physical measurements require calibration; automated measurements are experimental.</p>
      {[a, b].filter(Boolean).map(s => s.issues?.length > 0 && <p key={s.id}>{label(s)}: {s.issues.join(' ')}</p>)}
    </div></div>

    <section className="comparison-card">
      <div className="comparison-toolbar">
        <div className="view-tabs" role="tablist" aria-label="Comparison view">
          {[['side', 'Side-by-Side Viewports'], ['overlay', 'Overlay / Opacity'], ['3d', '3D / Tissue Preview']].map(([mode, title]) =>
            <button key={mode} role="tab" aria-selected={viewMode === mode} className={viewMode === mode ? 'active' : ''} disabled={mode === 'overlay' && !a} onClick={() => setViewMode(mode)}>{title}</button>)}
        </div><span className="toolbar-status">Real scan data · Independent views</span>
      </div>
      {viewMode === 'side' && <div className={styles.sideStage}>
        {a ? <ReviewViewport key={`a-${a.id}`} scanId={a.id} returnTo={returnTo} onLeave={rememberReview} label={`Scan A · ${label(a)}`} /> : <div className={styles.placeholder}>A second completed scan is needed for side-by-side review.</div>}
        <ReviewViewport key={`b-${b.id}`} scanId={b.id} returnTo={returnTo} onLeave={rememberReview} label={`Scan B · ${label(b)}`} />
      </div>}
      {viewMode === 'overlay' && a && <FrameOverlay key={`${a.id}-${b.id}`} a={a} b={b} />}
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

    {hasDemo && <div className="comparison-warning" role="status"><span className="warning-symbol">!</span><div>
      <strong>{demo ? 'Demo measurements — not actual scan results' : 'Actual measurements shown'}</strong>
      <p>{demo ? 'The table and graph below use random sample values for a UI preview only. They do not show measured sizes or healing. Original measurements, calibration, 3D scans, tissue analysis, and PDF reports are unchanged. Comparison export is disabled during preview.' : 'Uncalibrated physical measurements remain unavailable. Saved demo values are hidden.'}</p>
      <button className="btn btn-secondary" aria-pressed={demo} onClick={() => setShowDemo(value => !value)}>{demo ? 'Show actual measurements' : 'Show demo measurements'}</button>
    </div></div>}
    <div className="analysis-grid">
      <section className="analysis-card"><div className="analysis-header"><div><span className="section-kicker">Geometric comparison</span><h2>Measurement deltas{demo && ' · Demo'}</h2></div><span className="decision-badge">{demo ? 'Synthetic preview' : 'Decision support'}</span></div>
        <div className="measurement-table"><div className="measurement-row measurement-head"><span>Metric</span><span>Scan A</span><span>Scan B</span><span>Apparent change</span></div>
          {measurementRows.map(({ key, label: title, unit }) => {
            const delta = measurementDelta(a, b, key, demo)
            return <div className="measurement-row" key={key}><strong>{title}</strong>
              <span>{formatMeasurement(measurementValue(a, key, demo), unit)}</span><span>{formatMeasurement(measurementValue(b, key, demo), unit)}</span>
              <div className="delta-values">{delta ? <><span className="delta negative">{formatMeasurement(delta.absolute, unit)}</span><span className="delta-percent negative">{delta.percent === null ? 'N/A %' : `${delta.percent.toFixed(1)}%`}</span></> : 'Unavailable'}</div>
            </div>
          })}
        </div>
      </section>
      <section className="analysis-card trend-card"><div className="analysis-header"><div><span className="section-kicker">Multi-visit trend</span><h2>Volume &amp; depth{demo && ' · Demo'}</h2></div></div><TrendChart scans={scans} demo={demo} /></section>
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
      <button className="export-button" disabled={!a || demo} title={demo ? 'Switch to actual measurements to export' : !a ? 'A second completed scan is needed' : 'Download actual measurements and saved tissue results'} onClick={exportSummary}>Export Comparison Summary <span>CSV</span></button>
    </footer>
  </div>
}

function FrameOverlay({ a, b }) {
  const [opacity, setOpacity] = useState(50)
  const [failed, setFailed] = useState(false)
  return <>
    <p className={styles.notice}>Unregistered video frames only. Opacity is a visual aid, not evidence of geometric alignment or healing.</p>
    <div className={styles.overlay}>
      {/* Original frames retain their aspect ratio; this is not a 3D registration. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={scanUrls.tissueFrame(a.id)} alt="Baseline video frame" onError={() => setFailed(true)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={scanUrls.tissueFrame(b.id)} alt="Current video frame" style={{ opacity: opacity / 100 }} onError={() => setFailed(true)} />
      {failed ? <div className={styles.viewerNotice} role="alert">A frame is unavailable. Use the 3D review or retry later.</div> :
        <label className={styles.overlayControl}>Current frame opacity: {opacity}%<input aria-label="Current frame opacity" type="range" min="0" max="100" value={opacity} onChange={e => setOpacity(Number(e.target.value))} /></label>}
    </div>
  </>
}

function TrendChart({ scans, demo = false }) {
  const latest = scans.at(-1)
  const series = [['volume_cm3', 'Volume', 'cm³', '#0284C7'], ['max_depth_mm', 'Max depth', 'mm', '#0F766E']]
  return <div className="trend-chart"><div className="trend-summary">{series.map(([key, title, unit, color]) => <div key={key}><i className="trend-dot" style={{ background: color }} /><span>{title}</span><strong>{formatMeasurement(measurementValue(latest, key, demo), unit)}</strong></div>)}</div>
    {scans.length < 2 ? <p className={styles.notice}>A second completed scan is needed to show a trend.</p> : <>
      <svg viewBox="0 0 430 180" role="img" aria-label={demo ? 'Demo volume and depth across visits; synthetic values, each series independently scaled' : 'Actual calibrated volume and depth across visits; each series independently scaled'}>
        {[30, 70, 110, 150].map(y => <line key={y} x1="28" x2="410" y1={y} y2={y} stroke="#E2E8F0" />)}
        {series.map(([key, , unit, color]) => {
          const values = scans.map(s => measurementValue(s, key, demo))
          const max = Math.max(1, ...values.filter(v => v !== null))
          const points = values.map((v, i) => v === null ? null : { x: 40 + i * 350 / (scans.length - 1), y: 150 - v / max * 120, v })
          return <g key={key}>{points.map((point, i) => point && <g key={i}>
            {points[i - 1] && <line x1={points[i - 1].x} y1={points[i - 1].y} x2={point.x} y2={point.y} stroke={color} strokeWidth="2" />}
            <circle cx={point.x} cy={point.y} r="4" fill="white" stroke={color} strokeWidth="2"><title>{`${demo ? 'Demo · ' : ''}Visit ${i + 1}: ${point.v} ${unit}`}</title></circle>
          </g>)}</g>
        })}
        {scans.map((s, i) => <text key={s.id} x={40 + i * 350 / (scans.length - 1)} y="174" textAnchor="middle" fill="#64748B" fontSize="10">{i + 1}</text>)}
      </svg><p className="helper">Visit number · Each series independently scaled. {demo ? 'Random demo values only; not evidence of healing. Scans without demo values are not plotted.' : 'Missing or uncalibrated values are not plotted.'}</p>
    </>}
  </div>
}
