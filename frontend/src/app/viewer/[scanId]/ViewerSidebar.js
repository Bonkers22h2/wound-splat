'use client'
import Link from 'next/link'
import { returnDestination, standaloneHref } from '@/lib/scanNavigation.mjs'
import { scanUrls } from '@/lib/api'
import { COLORS } from '@/lib/theme'

const toggleButtonStyle = (active, busy) => ({
  display: 'block',
  width: '100%',
  background: active ? COLORS.primary : 'white',
  color: active ? 'white' : COLORS.primary,
  padding: '11px 12px',
  borderRadius: '7px',
  textAlign: 'center',
  fontWeight: 600,
  fontSize: '14px',
  marginBottom: '8px',
  border: `1px solid ${COLORS.primary}`,
  cursor: busy ? 'wait' : 'pointer',
  opacity: busy ? 0.7 : 1,
})

function MeasurementsList({ measurements }) {
  const calibrated = measurements.scale_calibrated
  const display = (value, unit) => calibrated && value != null ? `${value} ${unit}` : 'Unavailable'
  const rows = [
    { label: 'Surface Area', value: display(measurements.surface_area_cm2, 'cm²') },
    { label: 'Volume', value: display(measurements.volume_cm3, 'cm³') },
    { label: 'Max Depth', value: display(measurements.max_depth_mm, 'mm') },
    { label: 'Width', value: display(measurements.width_cm, 'cm') },
    { label: 'Height', value: display(measurements.height_cm, 'cm') },
  ]
  return (
    <div style={{ marginBottom: '1.5rem' }}>
      <p style={{ fontSize: '11px', fontWeight: 700, color: COLORS.primary, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '0.75rem' }}>
        Measurements
      </p>
      {rows.map(row => (
        <div key={row.label} style={{
          display: 'flex', justifyContent: 'space-between',
          padding: '8px 0', borderBottom: '1px solid #f3f4f6', fontSize: '13px',
        }}>
          <span style={{ color: COLORS.textMuted }}>{row.label}</span>
          <span style={{ fontWeight: 600 }}>{row.value}</span>
        </div>
      ))}
      <p style={{
        marginTop: '0.6rem', fontSize: '12px', borderRadius: '6px', padding: '6px 10px',
        background: calibrated ? '#f0fdf4' : '#fffbeb',
        color: calibrated ? '#166534' : '#92400e',
        border: `1px solid ${calibrated ? '#bbf7d0' : '#fde68a'}`,
      }}>
        {calibrated
          ? 'Scale calibrated from the size reference in the video'
          : 'Physical sizes are unavailable without a known scale. Include the matching coin or a bank card when filming.'}
      </p>
      <p style={{ fontSize: '12px', color: COLORS.textMuted }}>
        {measurements.measurement_status === 'boundary_review_required'
          ? 'Measurements withheld: the wound boundary needs review.'
          : ['auto', 'surface'].includes(measurements.measurement_mode)
          ? 'Experimental measurement method. Accuracy has not been validated.'
          : 'Scale calibration does not establish measurement accuracy.'}
      </p>
    </div>
  )
}

function ReconstructionQuality({ measurements }) {
  const hasFrameCounts =
    measurements.frames_registered != null && measurements.frames_extracted != null
  return (
    <div style={{ marginBottom: '1.5rem' }}>
      <p style={{ fontSize: '11px', fontWeight: 700, color: COLORS.primary, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '0.75rem' }}>
        Reconstruction Quality
      </p>
      <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '12px', textAlign: 'center' }}>
        <p style={{ fontSize: '28px', fontWeight: 700, color: COLORS.primary }}>
          {measurements.registration_rate != null ? `${measurements.registration_rate}%` : 'N/A'}
        </p>
        <p style={{ fontSize: '12px', color: COLORS.textMuted }}>
          {hasFrameCounts
            ? `${measurements.frames_registered} of ${measurements.frames_extracted} frames used`
            : 'Frame registration rate'}
        </p>
      </div>
    </div>
  )
}

// Right-hand sidebar: measurements, quality, view-mode toggles, and downloads.
export default function ViewerSidebar({
  scanId,
  returnTo,
  measurements,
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
    <div style={{
      width: '320px', background: 'white', borderLeft: `1px solid ${COLORS.border}`,
      padding: '22px', overflowY: 'auto',
    }}>
      <Link href={back.href} style={{ display: 'block', marginBottom: '18px', color: COLORS.primary, fontWeight: 700 }}>← {back.label}</Link>
      <h2 style={{ fontWeight: 700, fontSize: '16px', marginBottom: '0.5rem' }}>3D Wound View</h2>
      <p style={{ color: COLORS.textMuted, fontSize: '13px', marginBottom: '1.5rem' }}>
        Scan ID: {scanId?.slice(0, 8)}...
      </p>

      {measurements && (
        <>
          <MeasurementsList measurements={measurements} />
          <ReconstructionQuality measurements={measurements} />
        </>
      )}

      <button
        onClick={onToggleSplat}
        disabled={splatLoading}
        style={toggleButtonStyle(splatView, splatLoading)}
      >
        {splatLoading ? 'Loading splats…' : (splatView ? 'Show Points' : 'Gaussian Splat View')}
      </button>

      <button
        onClick={onToggleSmooth}
        disabled={meshLoading}
        style={toggleButtonStyle(smoothSurface, meshLoading)}
      >
        {meshLoading ? 'Generating surface…' : (smoothSurface ? 'Show Points' : 'Smooth Surface')}
      </button>

      <button
        onClick={onToggleFullScene}
        disabled={fullLoading}
        style={toggleButtonStyle(fullScene, fullLoading)}
      >
        {fullLoading ? 'Loading full scene…' : (fullScene ? 'Show Wound Only' : 'Show Full Scene')}
      </button>

      <Link
        href={standaloneHref('tissue', scanId, viewerHref)}
        style={{ ...toggleButtonStyle(false, false), textDecoration: 'none' }}
      >
        Analyse Tissue Types
      </Link>

      <a
        href={scanUrls.reportPdf(scanId)}
        style={{
          display: 'block', background: COLORS.primary, color: 'white',
          padding: '10px', borderRadius: '8px', textAlign: 'center',
          textDecoration: 'none', fontWeight: 600, fontSize: '14px',
          marginBottom: '8px',
        }}
      >
        Download Report PDF
      </a>
      <Link
        href={back.href}
        style={{
          display: 'block', background: 'white', color: '#374151',
          padding: '10px', borderRadius: '8px', textAlign: 'center',
          textDecoration: 'none', fontWeight: 500, fontSize: '14px',
          border: `1px solid ${COLORS.border}`,
        }}
      >
        {back.label}
      </Link>
    </div>
  )
}
