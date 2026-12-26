'use client'
import { COLORS, TISSUE_LABELS } from '@/lib/theme'

export default function TissueBreakdown({ result }) {
  if (!result) return null

  if (result.no_wound_detected) {
    return (
      <div className="notice notice-warning">
        <strong>No wound found in that box.</strong>
        <p style={{ margin: '6px 0 0' }}>
          Less than 1% of the selection looked like wound tissue, so no
          percentages are shown — they would be based on a handful of pixels.
          Try drawing the box around the wound itself.
        </p>
      </div>
    )
  }

  const woundShare = result.wound_fraction_of_box

  return (
    <div>
      <h3 style={{ fontSize: '1rem', marginBottom: 6 }}>Tissue breakdown</h3>
      <p className="result-guide">Colors match the overlay. Each percentage is a share of the area the model identified as wound tissue.</p>
      {TISSUE_LABELS.map(({ key, label, color }) => {
        const value = result.percentages?.[key]
        if (value == null) return null
        return (
          <div key={key} style={{ marginBottom: '14px' }}>
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              marginBottom: '5px',
            }}>
              <span className="tissue-result-label" style={{ fontSize: '0.9375rem', fontWeight: 700 }}>
                <i className="tissue-swatch" style={{ background: color }} aria-hidden="true" />{label}
              </span>
              <span className="tabular" style={{ fontSize: '0.9375rem', fontWeight: 750, color: COLORS.heading }}>
                {value.toFixed(1)}%
              </span>
            </div>
            <div style={{
              height: '8px',
              borderRadius: '999px',
              background: '#EAEFED',
              overflow: 'hidden',
            }}>
              <div style={{
                width: `${value}%`,
                height: '100%',
                background: color,
                borderRadius: '999px',
              }} />
            </div>
          </div>
        )
      })}

      <p style={{
        marginTop: '14px',
        fontSize: '0.875rem',
        lineHeight: 1.55,
        color: COLORS.textMuted,
        borderTop: `1px solid ${COLORS.border}`,
        paddingTop: '12px',
      }}>
        Changing the selected area can change these estimates.
        {woundShare != null && (
          <> The model called <strong>{(woundShare * 100).toFixed(0)}%</strong> of
          the box wound tissue; that figure depends on the box, so draw it
          close around the wound.</>
        )}
      </p>
    </div>
  )
}
