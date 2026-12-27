import assert from 'node:assert/strict'
import test from 'node:test'
import { clinicianData, createSessionData, patientData } from './sessionData.mjs'
import { authApi, dashboardApi, patientApi, patientPortalApi, scanApi } from './api.js'

test('coalesces overlapping requests, reuses fresh results, and refreshes stale data', async () => {
  let now = 0
  let requests = 0
  const cache = createSessionData(() => now)
  const load = async () => ++requests
  cache.setIdentity('doctor')

  assert.deepEqual(await Promise.all([cache.read('scans', load), cache.read('scans', load)]), [1, 1])
  assert.equal(await cache.read('scans', load), 1)
  now = 30_001
  assert.equal(cache.peek('scans'), 1)
  assert.equal(await cache.read('scans', load), 2)
  assert.equal(await cache.read('scans', load, 0), 3)
})

test('a late request cannot restore data invalidated by an edit', async () => {
  const cache = createSessionData()
  cache.setIdentity('doctor')
  let resolve
  const request = cache.read('review', () => new Promise(done => { resolve = done }))
  await Promise.resolve()
  cache.invalidate('review')
  assert.equal(await cache.read('review', async () => 'updated'), 'updated')
  resolve('old')
  await request
  assert.equal(cache.peek('review'), 'updated')
})

test('same-account sign-out and sign-in discard in-flight reads and existing values', async () => {
  const cache = createSessionData()
  cache.setIdentity('doctor')
  await cache.read('patients', async () => ['old session'])
  let resolve
  const request = cache.read('review', () => new Promise(done => { resolve = done }))
  await Promise.resolve()
  cache.setIdentity(null)
  cache.setIdentity('doctor')
  resolve('old session')
  await assert.rejects(request, { status: 403 })
  assert.equal(cache.peek('patients'), undefined)
  assert.equal(cache.peek('review'), undefined)
})

test('patient and clinician caches are isolated and access errors evict prior values', async () => {
  const clinician = createSessionData()
  const patient = createSessionData()
  assert.equal(await patient.read('history', async () => 'unverified'), 'unverified')
  assert.equal(patient.peek('history'), undefined)
  clinician.setIdentity('same-id')
  patient.setIdentity('same-id')
  await clinician.read('history', async () => 'clinical')
  await patient.read('history', async () => 'patient')
  await assert.rejects(patient.read('history', async () => {
    throw Object.assign(new Error('Access revoked'), { status: 401 })
  }, 0))
  assert.equal(patient.peek('history'), undefined)
  assert.equal(clinician.peek('history'), 'clinical')
})

test('clinician pages share their requests and a patient write forces fresh data', async t => {
  clinicianData.setIdentity('doctor')
  t.after(() => clinicianData.setIdentity(null))
  const requests = []
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    requests.push(`${options.method ?? 'GET'} ${path}`)
    if (path === '/api/auth/me') return Response.json({ id: 'doctor' })
    return Response.json(path.endsWith('/summary') ? {} : [])
  })

  await dashboardApi.getSummary()
  await patientApi.list()
  await scanApi.adminSummary()
  await scanApi.adminQueue()
  await dashboardApi.getSummary()
  assert.equal(requests.length, 3)

  await authApi.me()
  await authApi.me()
  assert.equal(requests.filter(item => item.endsWith('/auth/me')).length, 2)
  await patientApi.create({ name: 'Test patient' })
  await patientApi.list()
  assert.equal(requests.filter(item => item === 'GET /api/patients').length, 2)
})

test('portal re-entry verifies the session and reuses only the verified patient history', async t => {
  let id = 'patient-one'
  t.after(() => patientData.setIdentity(null))
  const requests = []
  t.mock.method(globalThis, 'fetch', async path => {
    requests.push(path)
    if (path.endsWith('/me')) return Response.json({ patient: { id } })
    if (path.endsWith('/logout')) return new Response(null, { status: 204 })
    return Response.json([{ id, status: 'rendered' }])
  })

  await patientPortalApi.me()
  await patientPortalApi.listScans()
  await patientPortalApi.me()
  await patientPortalApi.listScans()
  assert.deepEqual(requests, ['/api/patient-portal/me', '/api/patient-portal/scans', '/api/patient-portal/me'])

  id = 'patient-two'
  await patientPortalApi.me()
  assert.equal(patientPortalApi.cachedScans(), undefined)
  assert.equal((await patientPortalApi.listScans())[0].id, id)
  await patientPortalApi.logout()
  assert.equal(patientPortalApi.cachedScans(), undefined)
})
