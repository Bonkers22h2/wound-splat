'use client'
import { useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import useWoundViewer from '../viewer/[scanId]/useWoundViewer'
import styles from './longitudinal.module.css'
import { standaloneHref, reviewHref } from '@/lib/scanNavigation.mjs'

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

export default function ReviewViewport({ scanId, label, returnTo, onLeave }) {
  const { mountRef, loading, error, fullLoading, meshLoading, splatLoading,
    splatView, smoothSurface, fullScene, rotateModel, resetRotation,
    toggleSplat, toggleSmooth, toggleFullScene } = useWoundViewer(scanId)
  const isCompactViewport = useSyncExternalStore(subscribeNarrow, getNarrowSnapshot, getServerNarrowSnapshot)
  const [interactive, setInteractive] = useState(false)
  const [showRotate, setShowRotate] = useState(false)
  const busy = loading || fullLoading || meshLoading || splatLoading
  const interactionLocked = isCompactViewport && !interactive

  return <div className={styles.viewer} aria-label={`${label} interactive 3D scan`}>
    <div ref={mountRef} className={styles.canvas} />
    <div className={styles.viewerTitle}>{label} <Link onNavigate={onLeave} href={standaloneHref('viewer', scanId, returnTo || reviewHref('', scanId))}>Full-screen viewer ↗</Link></div>
    {loading && <div className={styles.viewerNotice} role="status">Loading 3D wound model…</div>}
    {error && <div className={styles.viewerNotice} role="alert">{error}</div>}
    {!loading && !error && interactionLocked && (
      <div className={styles.interactOverlay}>
        <button type="button" className={styles.interactLockBtn} onClick={() => setInteractive(true)}>
          Tap to rotate 3D
        </button>
      </div>
    )}
    {!loading && !error && <>
      {isCompactViewport && interactive && (
        <button type="button" className={styles.interactDoneBtn} onClick={() => setInteractive(false)}>
          Done rotating
        </button>
      )}
      <div className={styles.rotationWrap}>
        <button
          type="button"
          className={styles.rotateToggle}
          aria-expanded={showRotate}
          onClick={() => setShowRotate(prev => !prev)}
        >
          {showRotate ? 'Hide rotate' : 'Rotate'}
        </button>
        <div
          className={`${styles.rotation} ${!showRotate ? styles.rotationCollapsed : ''}`}
          aria-label={`${label} orientation controls`}
        >
          {['x', 'y', 'z'].map(axis => <span key={axis}>
            <button type="button" aria-label={`${label} rotate ${axis} minus 90 degrees`} onClick={() => rotateModel(axis, -90)}>{axis.toUpperCase()} −</button>
            <button type="button" aria-label={`${label} rotate ${axis} plus 90 degrees`} onClick={() => rotateModel(axis, 90)}>{axis.toUpperCase()} +</button>
          </span>)}
          <button type="button" onClick={resetRotation}>Reset</button>
        </div>
      </div>
      <div className={styles.viewModes}>
        <button type="button" disabled={busy} aria-pressed={splatView} onClick={toggleSplat}>{splatLoading ? 'Loading…' : splatView ? 'Show Points' : 'Gaussian Splats'}</button>
        <button type="button" disabled={busy} aria-pressed={smoothSurface} onClick={toggleSmooth}>{meshLoading ? 'Loading…' : smoothSurface ? 'Show Points' : 'Smooth Surface'}</button>
        <button type="button" disabled={busy} aria-pressed={fullScene} onClick={toggleFullScene}>{fullLoading ? 'Loading…' : fullScene ? 'Wound Crop' : 'Full Scene'}</button>
      </div>
      <span className={styles.gestureHint}>
        <span className={styles.gestureHintDesktop}>Drag to rotate · Scroll to zoom · Right-click to pan</span>
        <span className={styles.gestureHintTouch}>1 finger rotate · Pinch zoom · 2 fingers pan</span>
      </span>
    </>}
  </div>
}
