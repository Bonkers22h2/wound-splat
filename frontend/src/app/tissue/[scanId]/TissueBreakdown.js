'use client'
import { COLORS } from '@/lib/theme'

// Clinical tissue legend for the wound review UI.
const TISSUES = [
  { key: 'granulation', label: 'Granulation', colour: COLORS.granulation, note: 'Healthy healing tissue' },
  { key: 'fibrin', label: 'Fibrin', colour: COLORS.fibrin, note: 'Yellow slough' },
  { key: 'callus', label: 'Callus', colour: COLORS.callus, note: 'Thickened skin at the edge' },
  { key: 'necrosis_eschar', label: 'Necrosis/eschar', colour: COLORS.necrosis_eschar, note: 'Model estimate' },
]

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
      {TISSUES.map(({ key, label, colour, note }) => {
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
              <span style={{ fontSize: '13px', fontWeight: 700, color: COLORS.heading }}>{label}</span>
              <span className="tabular" style={{ fontSize: '14px', fontWeight: 750, color: COLORS.heading }}>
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
                background: colour,
                borderRadius: '999px',
              }} />
            </div>
            <span style={{ fontSize: '12px', color: COLORS.textMuted }}>{note}</span>
          </div>
        )
      })}

      <p style={{
        marginTop: '14px',
        fontSize: '12px',
        lineHeight: 1.55,
        color: COLORS.textMuted,
        borderTop: `1px solid ${COLORS.border}`,
        paddingTop: '12px',
      }}>
        Percentages describe the tissue the model identified in the selection and total 100%.
        Changing the selected area can change these results.
        {woundShare != null && (
          <> The model called <strong>{(woundShare * 100).toFixed(0)}%</strong> of
          the box wound tissue; that figure depends on the box, so draw it
          close around the wound.</>
        )}
      </p>
    </div>
  )
}
