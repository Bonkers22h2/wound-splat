import test from 'node:test'
import assert from 'node:assert/strict'
import * as forms from './scopedForm.mjs'

const empty = { text: '', scanId: '', busy: false, notice: null }

test('a wound change never carries a note or scan selection to the new wound', () => {
  assert.equal(typeof forms.readScopedForm, 'function')
  const state = { context: 'patient-a/wound-a', value: { ...empty, text: 'Wound A note', scanId: 'scan-a' } }
  assert.deepEqual(forms.readScopedForm(state, 'patient-a/wound-b', empty), empty)
  assert.deepEqual(forms.readScopedForm(state, 'patient-b/wound-a', empty), empty)
  assert.equal(forms.readScopedForm(state, 'patient-a/wound-a', empty).text, 'Wound A note')
})

test('late save completion cannot erase the new wound draft or show its notice', () => {
  assert.equal(typeof forms.completeScopedForm, 'function')
  const state = { context: 'wound-b', value: { ...empty, text: 'New wound note' } }
  assert.deepEqual(forms.completeScopedForm(state, 'wound-a', { text: '', notice: 'Saved A' }), state)
  assert.deepEqual(forms.completeScopedForm(state, 'wound-b', { text: '', notice: 'Saved B' }).value,
    { ...empty, text: '', notice: 'Saved B' })
})
