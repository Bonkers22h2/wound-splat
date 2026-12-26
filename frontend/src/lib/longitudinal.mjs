export const measurementRows = [
  { key: 'surface_area_cm2', label: 'Planar Surface Area', unit: 'cm²' },
  { key: 'volume_cm3', label: 'Cavity Volume', unit: 'cm³' },
  { key: 'max_depth_mm', label: 'Max Depth', unit: 'mm' },
  { key: 'width_cm', label: 'Width', unit: 'cm' },
  { key: 'height_cm', label: 'Height', unit: 'cm' },
]

export function assessmentDate(scan) {
  return scan?.assessed_at || scan?.completed_at || scan?.created_at || ''
}

export function prepareScans(scans) {
  return scans.filter(scan => scan.status === 'rendered')
    .sort((a, b) => Date.parse(assessmentDate(a)) - Date.parse(assessmentDate(b))
      || Date.parse(a.created_at) - Date.parse(b.created_at)
      || String(a.id).localeCompare(String(b.id)))
}


export function selectPair(scans, preferredId = '') {
  const b = scans.find(scan => scan.id === preferredId)?.id || scans.at(-1)?.id || ''
  const first = scans[0]?.id || ''
  const last = scans.at(-1)?.id || ''
  const a = scans.length < 2 ? '' : b === first ? last : first
  return { a, b }
}

export function measurementValue(scan, key) {
  // Never use synthetic preview values, including records saved for old UI demos.
  const measurements = scan?.measurements
  if (measurements?.synthetic || !measurements?.scale_calibrated || measurements.measurement_status === 'boundary_review_required') return null
  const value = measurements[key]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function measurementDelta(a, b, key) {
  const previous = measurementValue(a, key)
  const current = measurementValue(b, key)
  if (!a || !b || a.id === b.id || previous === null || current === null) return null
  const absolute = current - previous
  return { absolute, percent: previous === 0 ? null : absolute / previous * 100 }
}

export function formatMeasurement(value, unit = '') {
  return value === null || value === undefined ? 'Unavailable' : `${value.toFixed(unit === 'mm' ? 1 : 2)}${unit ? ` ${unit}` : ''}`
}

export function comparisonCsv(patient, a, b) {
  const rows = [
    ['Patient', patient.name, 'Code', patient.patient_code],
    ['Scan', 'ID', 'Date', 'Calibrated'],
    ['A', a?.id || 'Unavailable', assessmentDate(a), Boolean(a?.measurements?.scale_calibrated)],
    ['B', b?.id || 'Unavailable', assessmentDate(b), Boolean(b?.measurements?.scale_calibrated)],
    ['Caution', 'Not spatially registered. Independently normalized views. Measurements are experimental, not validated clinical accuracy.'],
    ['Metric', 'Unit', 'Scan A', 'Scan B', 'Change', 'Change (%)'],
    ...measurementRows.map(({ key, label, unit }) => {
      const delta = measurementDelta(a, b, key)
      return [label, unit, measurementValue(a, key) ?? 'Unavailable', measurementValue(b, key) ?? 'Unavailable', delta?.absolute ?? 'Unavailable', delta?.percent ?? 'Unavailable']
    }),
    ['Tissue', 'Scan A (%)', 'Scan B (%)'],
    ...['granulation', 'fibrin', 'callus', 'necrosis_eschar'].map(key => [key,
      a?.tissue?.no_wound_detected ? 'No wound detected' : a?.tissue?.percentages?.[key] ?? 'Unavailable',
      b?.tissue?.no_wound_detected ? 'No wound detected' : b?.tissue?.percentages?.[key] ?? 'Unavailable']),
  ]
  return rows.map(row => row.map(value => {
    let text = String(value)
    if (typeof value === 'string' && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`
    return `"${text.replaceAll('"', '""')}"`
  }).join(',')).join('\r\n')
}
