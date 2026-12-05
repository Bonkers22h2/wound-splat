import test from 'node:test'
import assert from 'node:assert/strict'
import { loadWoundContext } from './woundContext.mjs'

const api = {
  patients: async () => [{ id: 'p', name: 'Owned' }],
  scan: async () => ({ patient_id: 'p', wound_id: 'w' }),
  wounds: async () => ({ wounds: [{ id: 'w', patient_id: 'p' }], unassigned_scans: [{ scan_id: 'old' }] }),
}
test('scan links resolve their real patient and wound; unassigned view stays available', async () => {
  assert.equal((await loadWoundContext(new URLSearchParams('scan=s'), api)).selectedWoundId, 'w')
  assert.equal((await loadWoundContext(new URLSearchParams('patient=p'), api)).selectedWoundId, '')
  assert.equal((await loadWoundContext(new URLSearchParams('patient=p&wound=w'), api)).selectedWoundId, 'w')
})
test('invalid patient or wound context fails closed instead of displaying another record', async () => {
  await assert.rejects(loadWoundContext(new URLSearchParams('patient=foreign'), api), /unavailable/)
  await assert.rejects(loadWoundContext(new URLSearchParams('patient=p&wound=foreign'), api), /unavailable/)
  await assert.rejects(loadWoundContext(new URLSearchParams('patient=foreign&scan=s'), api), /unavailable/)
})
