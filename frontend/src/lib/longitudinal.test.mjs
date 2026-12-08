import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareScans, selectPair, measurementValue, measurementDelta, comparisonCsv } from './longitudinal.mjs'
import { metricPlot } from './trendChart.mjs'

const scan = (id, value, calibrated = true) => ({
  id, status: 'rendered', created_at: '2026-11-27T10:00:00Z',
  measurements: { scale_calibrated: calibrated, volume_cm3: value },
})

test('visit chronology and CSV use assessment, completion, then upload dates', () => {
  const scans = [
    { ...scan('late-completion', 2), created_at: '2026-11-20T00:00:00Z', completed_at: '2026-11-29T00:00:00Z' },
    { ...scan('backdated', 3), assessed_at: '2026-11-10T00:00:00Z' },
    scan('upload-fallback', 4),
  ]
  assert.deepEqual(prepareScans(scans).map(s => s.id), ['backdated', 'upload-fallback', 'late-completion'])
  const csv = comparisonCsv({ name: 'Test', patient_code: 'P' }, scans[1], scans[0])
  assert.match(csv, /"A","backdated","2026-11-10T00:00:00Z"/)
  assert.match(csv, /"B","late-completion","2026-11-29T00:00:00Z"/)
})

test('synthetic values are ignored even when a legacy caller requests demo mode', () => {
  const a = scan('a', 901, false)
  const b = scan('b', 902, false)
  a.measurements.demo_preview = { synthetic: true, volume_cm3: 4 }
  b.measurements.demo_preview = { synthetic: true, volume_cm3: 3 }
  assert.equal(measurementValue(a, 'volume_cm3'), null)
  assert.equal(measurementValue(a, 'volume_cm3', true), null)
  assert.equal(measurementDelta(a, b, 'volume_cm3', true), null)
  assert.equal(measurementValue(scan('real', 9), 'volume_cm3', true), 9)
  assert.equal(measurementValue({ measurements: { demo_preview: { volume_cm3: 5 } } }, 'volume_cm3', true), null)
  assert.equal(measurementValue(a, 'width_cm', true), null)
  const csv = comparisonCsv({ name: 'Test', patient_code: 'P' }, a, b)
  assert.match(csv, /"Cavity Volume","cm³","Unavailable","Unavailable"/)
  assert.equal(a.measurements.scale_calibrated, false)
  assert.equal(measurementValue({ measurements: { synthetic: true, scale_calibrated: true, volume_cm3: 99 } }, 'volume_cm3'), null)
})

test('only completed scans enter the chronological review history', () => {
  const input = [scan('later', 2), { ...scan('earlier', 3), created_at: '2026-11-26T10:00:00Z' }, { ...scan('queued', 0), status: 'queued' }]
  assert.deepEqual(prepareScans(input).map(s => s.id), ['earlier', 'later'])
  assert.equal(input[0].id, 'later')
})
test('zero and one scan never produce a fabricated baseline', () => {
  assert.deepEqual(selectPair([]), { a: '', b: '' })
  assert.deepEqual(selectPair([scan('only', 2)]), { a: '', b: 'only' })
})
test('default comparison spans first and latest scans; selected pairs remain distinct', () => {
  const scans = [scan('a', 1), scan('b', 2), scan('c', 3)]
  assert.deepEqual(selectPair(scans, 'other-patient'), { a: 'a', b: 'c' })
  assert.deepEqual(selectPair(scans, 'b'), { a: 'a', b: 'b' })
  assert.deepEqual(selectPair(scans, 'a'), { a: 'c', b: 'a' })
})
test('trend points use elapsed dates and keep uncalibrated values unavailable', () => {
  const scans = [
    { ...scan('day-1', 4), assessed_at: '2026-10-01T00:00:00Z' },
    { ...scan('day-2', 3, false), assessed_at: '2026-10-02T00:00:00Z' },
    { ...scan('day-11', 2), assessed_at: '2026-10-11T00:00:00Z' },
  ]
  const plot = metricPlot(scans, 'volume_cm3')
  assert.equal(plot.points[0].x, 50)
  assert.equal(plot.points[1].x, 82)
  assert.equal(plot.points[2].x, 370)
  assert.equal(plot.points[1].y, null)
  assert.equal(plot.points[2].value, 2)
})
test('missing, uncalibrated, nonfinite and withheld measurements are unavailable', () => {
  for (const s of [null, scan('a', null), scan('a', 10, false), scan('a', NaN),
    { ...scan('a', 10), measurements: { scale_calibrated: true, volume_cm3: 10, measurement_status: 'boundary_review_required' } }]) {
    assert.equal(measurementValue(s, 'volume_cm3'), null)
  }
  assert.equal(measurementValue(scan('a', 0), 'volume_cm3'), 0)
})
test('deltas require distinct scans and retain unavailable zero-baseline percentages', () => {
  assert.deepEqual(measurementDelta(scan('a', 4), scan('b', 3), 'volume_cm3'), { absolute: -1, percent: -25 })
  assert.deepEqual(measurementDelta(scan('a', 0), scan('b', 3), 'volume_cm3'), { absolute: 3, percent: null })
  assert.equal(measurementDelta(scan('a', 4), scan('a', 4), 'volume_cm3'), null)
  assert.equal(measurementDelta(scan('a', 4, false), scan('b', 3), 'volume_cm3'), null)
})
test('CSV contains actual IDs, escaped patient text and no invented values', () => {
  const csv = comparisonCsv({ name: '=unsafe,"name"', patient_code: 'PT-001' }, scan('actual-a', 2, false), scan('actual-b', 1))
  assert.ok(csv.includes('actual-a'))
  assert.ok(csv.includes('actual-b'))
  assert.ok(csv.includes("'=unsafe,"))
  assert.ok(csv.includes('""name""'))
  assert.ok(csv.includes('Unavailable'))
  assert.ok(csv.includes('Not spatially registered'))
})