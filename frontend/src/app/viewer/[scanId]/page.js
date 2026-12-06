'use client'
import { useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import Image from 'next/image'
import Navbar from '../../components/Navbar'
import { scanApi } from '@/lib/api'
import useWoundViewer from './useWoundViewer'
import OrientationControls from './OrientationControls'
import ViewerSidebar from './ViewerSidebar'
import { DEMO_MEASUREMENTS } from '@/lib/demo'
import { createSnapshotLoader } from '@/lib/reviewSnapshot.mjs'
import { retainClinicalData } from '@/lib/sessionGuard.mjs'

export default function ViewerPage() {
  const { scanId } = useParams()
  const params = useSearchParams()
  return <ScanViewer key={scanId} scanId={scanId} returnTo={params.get('returnTo')} />
}

function ScanViewer({ scanId, returnTo }) {
  const demoMode = String(scanId).startsWith('demo-')
  const { mountRef, loading, error, rotateModel, resetRotation,
    splatView, splatLoading, toggleSplat, smoothSurface, meshLoading,
    toggleSmooth, fullScene, fullLoading, toggleFullScene } = useWoundViewer(scanId)

  const [measurements, setMeasurements] = useState(demoMode ? DEMO_MEASUREMENTS : null)
  const [measurementError, setMeasurementError] = useState('')
  const [measurementsLoading, setMeasurementsLoading] = useState(!demoMode)
  const measurementLoader = useRef(null)

  useEffect(() => {
    if (demoMode) return
    const loader = createSnapshotLoader(
      async () => {
        const data = await scanApi.measurements(scanId)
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
  }, [scanId, demoMode])

  const viewerReady = !loading && !error

  return (
    <>
      <Navbar />
      <div className="viewer-shell">
        <div className="viewer-canvas">
          <div ref={mountRef} style={{ width: '100%', height: '100%' }} />
          {String(scanId).startsWith('demo-') && (
            <div style={{ position:'absolute', inset:0, display:'grid', placeItems:'center', pointerEvents:'none' }}>
              <div style={{ width:'min(44vw,380px)', aspectRatio:'1', borderRadius:'50%', background:'radial-gradient(circle at 48% 48%,#10B981 0 18%,#F59E0B 19% 40%,#3B82F6 41% 47%,rgba(16,185,129,.20) 48% 67%,rgba(59,130,246,.12) 68% 76%,transparent 77%)', boxShadow:'0 26px 80px rgba(16,185,129,.20), inset 0 0 30px rgba(255,255,255,.10)', transform:'perspective(600px) rotateX(8deg)' }}>
                <div style={{ position:'relative', width:'100%', height:'100%', borderRadius:'50%', border:'1px solid rgba(226,232,240,.12)' }} />
              </div>
            </div>
          )}

          {loading && (
            <div className="viewer-loading">
              <div className="brand-mark" style={{ marginBottom:'12px' }}><Image src="/wound-splat-logo.png" alt="" fill sizes="38px" /></div>
              <p style={{ fontWeight:750 }}>Loading 3D wound model</p>
              <p style={{ fontSize:'12px', color:'#94A3B8', marginTop:'6px' }}>Preparing the reconstruction</p>
            </div>
          )}

          {error && (
            <div className="viewer-loading">
              <div className="status status-failed" style={{ marginBottom:'10px' }}>Model unavailable</div>
              <p style={{ fontWeight:750 }}>{error}</p>
            </div>
          )}

          {viewerReady && (
            <div className="viewer-controls">
              <OrientationControls onRotate={rotateModel} onReset={resetRotation} />
            </div>
          )}

          {viewerReady && (
            <div className="viewer-hint">Drag to rotate · Scroll to zoom · Right-click to pan</div>
          )}
        </div>

        <ViewerSidebar
          returnTo={returnTo}
          scanId={scanId}
          measurements={measurements}
          measurementError={measurementError}
          measurementsLoading={measurementsLoading}
          onRetryMeasurements={() => { setMeasurementsLoading(true); void measurementLoader.current?.refresh() }}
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
