'use client'
import Link from 'next/link'
import useWoundViewer from '../viewer/[scanId]/useWoundViewer'
import styles from './longitudinal.module.css'
import { standaloneHref, reviewHref } from '@/lib/scanNavigation.mjs'

export default function ReviewViewport({ scanId, label, returnTo, onLeave }) {
  const { mountRef, loading, error, fullLoading, meshLoading, splatLoading,
    splatView, smoothSurface, fullScene, rotateModel, resetRotation,
    toggleSplat, toggleSmooth, toggleFullScene } = useWoundViewer(scanId)
  const busy = loading || fullLoading || meshLoading || splatLoading
  return <div className={styles.viewer} aria-label={`${label} interactive 3D scan`}>
    <div ref={mountRef} className={styles.canvas} />
    <div className={styles.viewerTitle}>{label} <Link onNavigate={onLeave} href={standaloneHref('viewer', scanId, returnTo || reviewHref('', scanId))}>Full-screen viewer ↗</Link></div>
    {loading && <div className={styles.viewerNotice} role="status">Loading 3D wound model…</div>}
    {error && <div className={styles.viewerNotice} role="alert">{error}</div>}
    {!loading && !error && <>
      <div className={styles.rotation} aria-label={`${label} orientation controls`}>
        {['x', 'y', 'z'].map(axis => <span key={axis}>
          <button aria-label={`${label} rotate ${axis} minus 90 degrees`} onClick={() => rotateModel(axis, -90)}>{axis.toUpperCase()} −</button>
          <button aria-label={`${label} rotate ${axis} plus 90 degrees`} onClick={() => rotateModel(axis, 90)}>{axis.toUpperCase()} +</button>
        </span>)}
        <button onClick={resetRotation}>Reset</button>
      </div>
      <div className={styles.viewModes}>
        <button disabled={busy} aria-pressed={splatView} onClick={toggleSplat}>{splatLoading ? 'Loading…' : splatView ? 'Show Points' : 'Gaussian Splats'}</button>
        <button disabled={busy} aria-pressed={smoothSurface} onClick={toggleSmooth}>{meshLoading ? 'Loading…' : smoothSurface ? 'Show Points' : 'Smooth Surface'}</button>
        <button disabled={busy} aria-pressed={fullScene} onClick={toggleFullScene}>{fullLoading ? 'Loading…' : fullScene ? 'Wound Crop' : 'Full Scene'}</button>
      </div>
      <span className={styles.gestureHint}>Drag to rotate · Scroll to zoom · Right-click to pan</span>
    </>}
  </div>
}
