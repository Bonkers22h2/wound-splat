'use client'
import { useState, useSyncExternalStore } from 'react'
import { controlButtonStyle, overlayLabelStyle } from './viewerStyles'

const AXES = ['x', 'y', 'z']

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

// Overlay panel with 90-degree rotation buttons for each axis plus a reset.
export default function OrientationControls({ onRotate, onReset }) {
  const isCompact = useSyncExternalStore(subscribeNarrow, getNarrowSnapshot, getServerNarrowSnapshot)
  const [mobileExpanded, setMobileExpanded] = useState(false)
  const expanded = !isCompact || mobileExpanded

  return (
    <div style={{
      background: 'rgba(16,24,22,0.86)',
      border: '1px solid rgba(223,235,230,0.16)',
      borderRadius: '10px',
      padding: isCompact && !expanded ? '4px' : '10px',
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
      backdropFilter: 'blur(8px)',
    }}>
      {isCompact ? (
        <button
          type="button"
          style={{ ...controlButtonStyle, minHeight: '40px', fontWeight: 700 }}
          aria-expanded={expanded}
          onClick={() => setMobileExpanded(prev => !prev)}
        >
          {expanded ? 'Hide controls' : 'Controls'}
        </button>
      ) : (
        <p style={{ ...overlayLabelStyle, marginBottom: '2px' }}>ORIENTATION</p>
      )}
      {expanded && (
        <>
          {AXES.map(axis => (
            <div key={axis} style={{ display: 'flex', gap: '6px' }}>
              <button type="button" style={controlButtonStyle} onClick={() => onRotate(axis, -90)}>
                {axis.toUpperCase()} −90°
              </button>
              <button type="button" style={controlButtonStyle} onClick={() => onRotate(axis, 90)}>
                {axis.toUpperCase()} +90°
              </button>
            </div>
          ))}
          <button
            type="button"
            style={{ ...controlButtonStyle, marginTop: '4px', textAlign: 'center' }}
            onClick={onReset}
          >
            Reset
          </button>
        </>
      )}
    </div>
  )
}
