export const COLORS = {
  primary: '#176B61',
  primaryHover: '#11554E',
  primaryPale: '#EDF7F4',
  secondary: '#2878A8',
  secondaryHover: '#1F628B',
  background: '#F5F7F6',
  surface: '#FFFFFF',
  border: '#DFE6E3',
  heading: '#152522',
  text: '#53645F',
  muted: '#899893',
  textMuted: '#687874',
}

// These swatches match the base colours in tissue/lib/inference.py.
export const TISSUE_LABELS = [
  { key: 'granulation', label: 'Granulation', color: '#28BE3C' },
  { key: 'fibrin', label: 'Fibrin', color: '#DC2828' },
  { key: 'callus', label: 'Callus', color: '#325ADC' },
  { key: 'necrosis_eschar', label: 'Necrosis/eschar', color: '#C837B4' },
]

export const STATUS_STYLE = {
  queued: { color: '#53645F', background: '#EEF2F0' },
  processing: { color: '#1F628B', background: '#E8F3F9' },
  rendered: { color: '#1F6342', background: '#E7F4EC' },
  calibrated: { color: '#1F6342', background: '#E7F4EC' },
  warning: { color: '#876017', background: '#F9F0DA' },
  failed: { color: '#9A3D3D', background: '#F8EAEA' },
}
