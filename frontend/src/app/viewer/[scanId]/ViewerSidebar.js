'use client'
import Link from 'next/link'
import { returnDestination, standaloneHref } from '@/lib/scanNavigation.mjs'
import { scanUrls } from '@/lib/api'
import { COLORS } from '@/lib/theme'
import { LoadError } from '../../components/LoadError'

function MeasurementsList({ measurements, patientPortal }) {
  const calibrated = measurements.scale_calibrated
  const showSize = calibrated && (!patientPortal || measurements.measurement_status !== 'boundary_review_required')
  const display = (value, unit) => (showSize && value != null ? `${value} ${unit}` : 'Unavailable')
  const rows = [
    { label: 'Surface Area', value: display(measurements.surface_area_cm2, 'cm²') },
    { label: 'Volume', value: display(measurements.volume_cm3, 'cm³') },
    { label: 'Max Depth', value: display(measurements.max_depth_mm, 'mm') },
    { label: 'Width', value: display(measurements.width_cm, 'cm') },
    { label: 'Height', value: display(measurements.height_cm, 'cm') },
  ]
  return (
    <div style={{ marginBottom: '20px' }}>
      <h3 className="viewer-section-title">{patientPortal ? 'Estimated wound size' : 'Wound measurements'}</h3>
      {patientPortal && !showSize ? (
        <p className="helper">Size estimates are unavailable for this scan.</p>
      ) : <>
      <dl className="viewer-measurements">
        {rows.map(row => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd className="tabular">{row.value}</dd>
          </div>
        ))}
      </dl>
      </>}
      {patientPortal ? (
        <p className="helper" style={{ marginTop: 8 }}>Your care team can explain these results.</p>
      ) : <>
      <div
        className={`notice ${calibrated ? 'notice-success' : 'notice-warning'}`}
        style={{ marginTop: '10px', padding: '9px 11px', fontSize: '0.875rem' }}
      >
        {calibrated
          ? 'Scale calibrated from the size reference in the video.'
          : 'Physical sizes are unavailable without a known scale. Include a matching coin or bank card when filming.'}
      </div>
      <p className="helper" style={{ marginTop: '8px' }}>
        {measurements.measurement_status === 'boundary_review_required'
          ? 'Measurements withheld: the wound boundary needs review.'
          : ['auto', 'surface'].includes(measurements.measurement_mode)
            ? 'Experimental measurement method. Accuracy has not been validated.'
            : 'Scale calibration does not establish clinical measurement accuracy.'}
      </p>
      </>}
    </div>
  )
}

function ReconstructionQuality({ measurements }) {
  const hasFrameCounts =
    measurements.frames_registered != null && measurements.frames_extracted != null
  return (
    <div style={{ marginBottom: '20px' }}>
      <h3 className="viewer-section-title">Frames used in the 3D scan</h3>
      <div
        style={{
          background: COLORS.primaryPale,
          border: `1px solid ${COLORS.border}`,
          borderRadius: '10px',
          padding: '14px',
          textAlign: 'center',
        }}
      >
        <p className="tabular" style={{ fontSize: '28px', fontWeight: 750, color: COLORS.primary }}>
          {measurements.registration_rate != null ? `${measurements.registration_rate}%` : 'N/A'}
        </p>
        <p className="helper" style={{ marginTop: '4px' }}>
          {hasFrameCounts
            ? `${measurements.frames_registered} of ${measurements.frames_extracted} frames used`
            : 'Share of video frames used to build the 3D scan'}
        </p>
      </div>
    </div>
  )
}

// Right-hand sidebar: measurements, quality, view-mode toggles, and downloads.
export default function ViewerSidebar({
  scanId,
  patientPortal = false,
  returnTo,
  measurements,
  measurementError,
  measurementsLoading,
  onRetryMeasurements,
  splatView,
  splatLoading,
  onToggleSplat,
  smoothSurface,
  meshLoading,
  onToggleSmooth,
  fullScene,
  fullLoading,
  onToggleFullScene,
}) {
  const back = returnDestination(returnTo, scanId, false)
  const viewerHref = standaloneHref('viewer', scanId, back.href)
  return (
    <aside id="viewer-details" className="viewer-panel">
      <Link href={back.href} className="btn-link" style={{ display: 'inline-flex', alignItems: 'center', minHeight: '40px', marginBottom: 14 }}>← {back.label}</Link>
      <h2 style={{ fontWeight: 750, fontSize: '17px', marginBottom: '4px' }}>3D Wound View</h2>
      <p className="helper" style={{ marginBottom: '18px' }}>
        Scan ID: <span className="mono-code">{scanId?.slice(0, 8)}…</span>
      </p>

      {measurementsLoading && <p role="status" className="helper">Loading measurements…</p>}
      <LoadError error={measurementError} stale={Boolean(measurements)} onRetry={onRetryMeasurements} />
      {measurements && (
        <>
          <MeasurementsList measurements={measurements} patientPortal={patientPortal} />
          {!patientPortal && <ReconstructionQuality measurements={measurements} />}
        </>
      )}

      <h3 className="viewer-section-title">3D display options</h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <button
          type="button"
          onClick={onToggleSplat}
          disabled={splatLoading}
          className={`btn btn-block ${splatView ? 'btn-primary' : 'btn-secondary'}`}
        >
          {splatLoading ? 'Loading splats…' : (splatView ? 'Show Points' : 'Gaussian Splat View')}
        </button>

        <button
          type="button"
          onClick={onToggleSmooth}
          disabled={meshLoading}
          className={`btn btn-block ${smoothSurface ? 'btn-primary' : 'btn-secondary'}`}
        >
          {meshLoading ? 'Generating surface…' : (smoothSurface ? 'Show Points' : 'Smooth Surface')}
        </button>

        <button
          type="button"
          onClick={onToggleFullScene}
          disabled={fullLoading}
          className={`btn btn-block ${fullScene ? 'btn-primary' : 'btn-secondary'}`}
        >
          {fullLoading ? 'Loading full scene…' : (fullScene ? 'Show Wound Only' : 'Show Full Scene')}
        </button>

      </div>

      <h3 className="viewer-section-title" style={{ marginTop: 20 }}>Analysis and report</h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {!patientPortal && (
          <Link href={standaloneHref('tissue', scanId, viewerHref)} className="btn btn-secondary btn-block">
            Analyse tissue
          </Link>
        )}

        <a href={scanUrls.reportPdf(scanId, patientPortal)} className="btn btn-primary btn-block">
          {patientPortal ? 'Download summary' : 'Download Report PDF'}
        </a>

        <Link href={back.href} className="btn btn-secondary btn-block">
          {back.label}
        </Link>
      </div>
    </aside>
  )
}
