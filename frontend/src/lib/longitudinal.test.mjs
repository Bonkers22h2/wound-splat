import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareScans, selectPair, measurementValue, measurementDelta, comparisonCsv, loadPatientHistory } from './longitudinal.mjs'

const scan = (id, value, calibrated = true) => ({
  id, status: 'rendered', created_at: '2026-11-27T10:00:00Z',
  measurements: { scale_calibrated: calibrated, volume_cm3: value },
})

test('demo values require explicit preview mode and never enter real exports', () => {
  const a = scan('a', 901, false)
  const b = scan('b', 902, false)
  a.measurements.demo_preview = { synthetic: true, volume_cm3: 4 }
  b.measurements.demo_preview = { synthetic: true, volume_cm3: 3 }
  assert.equal(measurementValue(a, 'volume_cm3'), null)
  assert.equal(measurementValue(a, 'volume_cm3', true), 4)
  assert.deepEqual(measurementDelta(a, b, 'volume_cm3', true), { absolute: -1, percent: -25 })
  assert.equal(measurementValue(scan('real', 9), 'volume_cm3', true), null)
  assert.equal(measurementValue({ measurements: { demo_preview: { volume_cm3: 5 } } }, 'volume_cm3', true), null)
  assert.equal(measurementValue(a, 'width_cm', true), null)
  const csv = comparisonCsv({ name: 'Test', patient_code: 'P' }, a, b)
  assert.match(csv, /"Cavity Volume","cm³","Unavailable","Unavailable"/)
  assert.equal(a.measurements.scale_calibrated, false)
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
test('selected pair is distinct and ignores IDs outside the current patient', () => {
  const scans = [scan('a', 1), scan('b', 2), scan('c', 3)]
  assert.deepEqual(selectPair(scans, 'other-patient'), { a: 'b', b: 'c' })
  assert.deepEqual(selectPair(scans, 'a'), { a: 'b', b: 'a' })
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

test('live loading scopes history to a patient and tolerates missing measurements/tissue', async () => {
  const api = {
    listForPatient: async id => { assert.equal(id, 'patient-1'); return [scan('actual', 2)] },
    get: async id => ({ id, patient_id: 'patient-1', frames_extracted: 80 }),
    measurements: async () => { throw Object.assign(new Error('not found'), { status: 404 }) },
    tissue: async () => null,
  }
  const data = await loadPatientHistory('patient-1', api)
  assert.equal(data.scans[0].frames_extracted, 80)
  assert.equal(data.scans[0].measurements, null)
  assert.equal(data.scans[0].tissue, null)
  assert.equal(data.pending, 0)
  api.get = async () => ({ patient_id: 'other-patient' })
  await assert.rejects(() => loadPatientHistory('patient-1', api), /different patient/)
})

test('authentication errors are never disguised as missing tissue data', async () => {
  const api = { listForPatient: async () => [scan('a', 1)], get: async () => ({ patient_id: 'p' }), measurements: async () => null,
    tissue: async () => { throw Object.assign(new Error('expired'), { status: 401 }) } }
  await assert.rejects(() => loadPatientHistory('p', api), { status: 401 })
})
