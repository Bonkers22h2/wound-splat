import test from 'node:test'
import assert from 'node:assert/strict'
import { createHistoryGuard, createSplatOwner } from './reviewLifecycle.mjs'

test('saving tissue invalidates an older history response but allows the next refresh', () => {
  const guard = createHistoryGuard()
  const beforeSave = guard.capture()
  assert.equal(guard.accepts(beforeSave), true)
  guard.invalidate()
  assert.equal(guard.accepts(beforeSave), false)
  assert.equal(guard.accepts(guard.capture()), true)
})

test('unmount disposes a splat immediately, even while its download is pending', async () => {
  const owner = createSplatOwner()
  let aborted = false
  let removed = false
  owner.track({ removeFromParent: () => { removed = true }, dispose: async () => { aborted = true } })
  owner.dispose()
  assert.equal(aborted, true)
  assert.equal(removed, true)
  let lateDisposed = false
  owner.track({ dispose: async () => { lateDisposed = true } })
  assert.equal(lateDisposed, true)
})

test('failed asynchronous splat disposal is handled instead of becoming an unhandled rejection', async () => {
  const errors = []
  const owner = createSplatOwner(error => errors.push(error.message))
  owner.track({ dispose: async () => { throw new Error('cleanup failed') } })
  owner.dispose()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(errors, ['cleanup failed'])
})
