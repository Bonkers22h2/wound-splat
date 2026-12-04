import test from 'node:test'
import assert from 'node:assert/strict'
import { patientHrefForCode, loadPortalPatient } from './patientNavigation.mjs'

test('PT-001 opens the real owned patient, never a hardcoded demo', async () => {
  const api = { list: async () => [{ id: 'real-p', patient_code: 'PT-001', name: 'Real patient' }] }
  assert.equal(await patientHrefForCode(' PT-001 ', api), '/patient?patient=real-p&tab=overview')
  await assert.rejects(() => patientHrefForCode('unknown', api), /not found/)
})

test('portal resolves only owned patient links and does not load scans for unknown IDs', async () => {
  let requested = []
  const patientApi = { list: async () => [{ id: 'p', patient_code: 'P', name: 'Patient' }] }
  const scanApi = { listForPatient: async id => { requested.push(id); return [{ id: 's' }] } }
  await assert.rejects(() => loadPortalPatient('other', patientApi, scanApi), /unavailable/)
  assert.deepEqual(requested, [])
  assert.deepEqual(await loadPortalPatient('p', patientApi, scanApi), {
    patient: { id: 'p', patient_code: 'P', name: 'Patient' }, scans: [{ id: 's' }],
  })
  assert.deepEqual(requested, ['p'])
})
