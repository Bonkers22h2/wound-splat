import test from 'node:test'
import assert from 'node:assert/strict'

test('wound review loads only the selected site and keeps unassigned scans accessible', async () => {
  const calls = []
  const api = {
    listForPatient: async () => [
      { id: 'one', wound_id: 'w1', status: 'rendered' },
      { id: 'two', wound_id: 'w2', status: 'rendered' },
      { id: 'legacy', wound_id: null, status: 'rendered' },
    ],
    get: async id => { calls.push(id); return { id, patient_id: 'p' } },
    measurements: async () => null, tissue: async () => null,
  }
  const selected = await loadPatientHistory('p', api, 'w1')
  assert.deepEqual(selected.scans.map(s => s.id), ['one'])
  assert.deepEqual(calls, ['one'])
  const unassigned = await loadPatientHistory('p', api, '')
  assert.deepEqual(unassigned.scans.map(s => s.id), ['legacy'])
})
import { prepareScans, selectPair, measurementValue, measurementDelta, comparisonCsv, loadPatientHistory } from './longitudinal.mjs'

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

test('history reorders enriched scan details when summaries omit completion dates', async () => {
  const rows = [
    { ...scan('a', 1), created_at: '2026-11-20T00:00:00Z' },
    { ...scan('b', 2), created_at: '2026-11-21T00:00:00Z' },
  ]
  const api = {
    listForPatient: async () => rows,
    get: async id => ({ ...rows.find(s => s.id === id), patient_id: 'p', completed_at: id === 'a' ? '2026-11-29T00:00:00Z' : '2026-11-22T00:00:00Z' }),
    measurements: async () => null, tissue: async () => null,
  }
  assert.deepEqual((await loadPatientHistory('p', api)).scans.map(s => s.id), ['b', 'a'])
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
