import test from 'node:test'
import assert from 'node:assert/strict'

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }

test('conditional review keeps one snapshot on 304 and transfers changed results together', async () => {
  const { createSnapshotLoader } = await import('./reviewSnapshot.mjs')
  const requests = [], displayed = [], errors = []
  const responses = [{ etag: 'v1', data: { scans: [1], summary: 1 } }, { notModified: true }, { etag: 'v2', data: { scans: [2], summary: 2 } }]
  const loader = createSnapshotLoader(async etag => { requests.push(etag); return responses.shift() }, value => displayed.push(value), error => errors.push(error))
  await loader.check(); await loader.check(); await loader.check()
  assert.deepEqual(requests, [null, 'v1', 'v1'])
  assert.deepEqual(displayed, [{ scans: [1], summary: 1 }, { scans: [2], summary: 2 }])
  assert.equal(errors.at(-1), null)
})

test('save invalidation rejects the in-flight snapshot and immediately fetches again', async () => {
  const { createSnapshotLoader } = await import('./reviewSnapshot.mjs')
  const pending = deferred(), displayed = [], tags = []
  let calls = 0
  const loader = createSnapshotLoader(async etag => { tags.push(etag); return ++calls === 1 ? pending.promise : { etag: 'new', data: 'after save' } }, value => displayed.push(value), () => {})
  const request = loader.check()
  loader.refresh()
  pending.resolve({ etag: 'old', data: 'before save' })
  await request
  assert.deepEqual(displayed, ['after save'])
  assert.deepEqual(tags, [null, null])
})

test('refresh failures are visible and a disposed context never publishes', async () => {
  const { createSnapshotLoader } = await import('./reviewSnapshot.mjs')
  const errors = [], displayed = []
  const failure = Object.assign(new Error('Session expired'), { status: 401 })
  const pending = deferred()
  let calls = 0
  const loader = createSnapshotLoader(async () => { if (++calls === 1) throw failure; return pending.promise }, value => displayed.push(value), e => errors.push(e))
  await loader.check()
  assert.equal(errors[0], failure)
  const request = loader.check()
  loader.dispose()
  pending.resolve({ etag: 'old', data: 'another patient' })
  await request
  assert.deepEqual(displayed, [])
})
