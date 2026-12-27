'use client'
import { useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import Navbar from '../../components/Navbar'
import { scanApi } from '@/lib/api'
import useWoundViewer from './useWoundViewer'
import OrientationControls from './OrientationControls'
import ViewerSidebar from './ViewerSidebar'
import { returnDestination } from '@/lib/scanNavigation.mjs'
import { createSnapshotLoader } from '@/lib/reviewSnapshot.mjs'
import { retainClinicalData } from '@/lib/sessionGuard.mjs'
import { clinicianData } from '@/lib/sessionData.mjs'

export default function ViewerPage() {
  const { scanId } = useParams()
  const params = useSearchParams()
  return <ScanViewer key={scanId} scanId={scanId} returnTo={params.get('returnTo')} />
}

function ScanViewer({ scanId, returnTo }) {
  const patientPortal = typeof returnTo === 'string' && returnTo.split('?')[0] === '/patient'
  const { mountRef, loading, error, rotateModel, resetRotation,
    splatView, splatLoading, toggleSplat, smoothSurface, meshLoading,
    toggleSmooth, fullScene, fullLoading, toggleFullScene } = useWoundViewer(scanId, patientPortal)

  const [measurements, setMeasurements] = useState(null)
  const [measurementError, setMeasurementError] = useState('')
  const [measurementsLoading, setMeasurementsLoading] = useState(true)
  const measurementLoader = useRef(null)

  useEffect(() => {
    const loader = createSnapshotLoader(
      async () => {
        const data = await scanApi.measurements(scanId, patientPortal)
        if (data?.status && data.status !== 'rendered') throw new Error(data.status === 'failed' ? 'Processing failed. Open Clinical Workspace for details.' : 'Measurements are not ready yet. Wait for processing to finish, then retry.')
        return { data, etag: null }
      },
      setMeasurements,
      err => {
        setMeasurementError(err?.message || '')
        setMeasurementsLoading(false)
        if (err) setMeasurements(current => retainClinicalData(current, err))
      },
    )
    measurementLoader.current = loader
    void loader.check()
    return () => { loader.dispose(); measurementLoader.current = null }
  }, [scanId, patientPortal])

  const viewerReady = !loading && !error
  const back = returnDestination(returnTo, scanId, false)

  return (
    <>
      {!patientPortal && <Navbar />}
      <div className="viewer-shell">
        <div className="viewer-mobile-bar">
          <Link href={back.href} className="btn btn-secondary">
            ← {back.label}
          </Link>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => document.getElementById('viewer-details')?.scrollIntoView({ behavior: 'smooth' })}
          >
            Measurements &amp; Details
          </button>
        </div>
        <div className="viewer-canvas">
          <div ref={mountRef} style={{ width: '100%', height: '100%' }} />
          {loading && (
            <div className="viewer-loading">
              <div className="brand-mark" style={{ marginBottom: '12px' }}><Image src="/wound-splat-logo.png" alt="" fill sizes="38px" /></div>
              <p style={{ fontWeight: 750 }}>Loading 3D wound model</p>
              <p style={{ fontSize: '12px', color: '#94A3B8', marginTop: '6px' }}>Preparing the reconstruction</p>
            </div>
          )}

          {error && (
            <div className="viewer-loading">
              <div className="status status-failed" style={{ marginBottom: '10px' }}>Model unavailable</div>
              <p style={{ fontWeight: 750 }}>{error}</p>
            </div>
          )}

          {viewerReady && (
            <div className="viewer-controls">
              <OrientationControls onRotate={rotateModel} onReset={resetRotation} />
            </div>
          )}

          {viewerReady && (
            <div className="viewer-hint">
              <span className="viewer-hint-desktop">Drag to rotate · Scroll to zoom · Right-click to pan</span>
              <span className="viewer-hint-touch">1 finger rotate · Pinch zoom · 2 fingers pan</span>
            </div>
          )}
        </div>

        <ViewerSidebar
          returnTo={returnTo}
          scanId={scanId}
          patientPortal={patientPortal}
          measurements={measurements}
          measurementError={measurementError}
          measurementsLoading={measurementsLoading}
          onRetryMeasurements={() => {
            if (!patientPortal) clinicianData.invalidate(`/scans/${scanId}/measurements`)
            setMeasurementsLoading(true)
            void measurementLoader.current?.refresh()
          }}
          splatView={splatView}
          splatLoading={splatLoading}
          onToggleSplat={toggleSplat}
          smoothSurface={smoothSurface}
          meshLoading={meshLoading}
          onToggleSmooth={toggleSmooth}
          fullScene={fullScene}
          fullLoading={fullLoading}
          onToggleFullScene={toggleFullScene}
        />
      </div>
    </>
  )
}
