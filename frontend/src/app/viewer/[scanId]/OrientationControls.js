'use client'
import { controlButtonStyle, overlayLabelStyle } from './viewerStyles'

const AXES = ['x', 'y', 'z']

// Overlay panel with 90-degree rotation buttons for each axis plus a reset.
export default function OrientationControls({ onRotate, onReset }) {
  return (
    <div style={{
      background: 'rgba(16,24,22,0.82)',
      border: '1px solid rgba(223,235,230,0.14)',
      borderRadius: '10px',
      padding: '10px',
      display: 'flex',
      flexDirection: 'column',
      gap: '6px',
      backdropFilter: 'blur(8px)',
    }}>
      <p style={{ ...overlayLabelStyle, marginBottom: '2px' }}>ORIENTATION</p>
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
    </div>
  )
}
