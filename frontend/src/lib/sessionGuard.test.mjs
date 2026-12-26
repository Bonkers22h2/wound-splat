import test from 'node:test'
import assert from 'node:assert/strict'
import {
  watchSession,
  notifySessionChange,
  retainClinicalData,
  isPatientPortalRoute,
  shouldRedirectAuthenticatedLogin,
} from './sessionGuard.mjs'

function environment() {
  const browser = new EventTarget()
  browser.document = new EventTarget()
  browser.document.visibilityState = 'visible'
  browser.localStorage = { setItem: (key, value) => { browser.saved = { key, value } } }
  browser.Event = Event
  return browser
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('another tab changing account hides cached content before revalidation and changes the subtree key', async () => {
  const browser = environment(), states = []
  let current = { id: 'doctor-a' }
  const guard = watchSession(browser, async () => current, state => states.push(state))
  await tick()
  assert.equal(states.at(-1).doctor.id, 'doctor-a')
  current = { id: 'doctor-b' }
  const event = new Event('storage')
  event.key = 'wound-splat-session-change'
  browser.dispatchEvent(event)
  assert.equal(states.at(-1).phase, 'checking')
  await tick()
  assert.equal(states.at(-1).doctor.id, 'doctor-b')
  guard.dispose()
})

test('focus and restored browser history revalidate; hidden pages stay concealed', async () => {
  const browser = environment(), states = []
  let doctor = { id: 'a' }
  const guard = watchSession(browser, async () => doctor, state => states.push(state))
  await tick()
  browser.document.visibilityState = 'hidden'
  browser.document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(states.at(-1).phase, 'checking')
  doctor = null
  browser.document.visibilityState = 'visible'
  browser.dispatchEvent(new Event('focus'))
  await tick()
  assert.equal(states.at(-1).phase, 'signed-out')
  doctor = { id: 'b' }
  browser.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  await tick()
  assert.equal(states.at(-1).doctor.id, 'b')
  guard.dispose()
})

test('a delayed old session response cannot restore the previous account', async () => {
  const browser = environment(), states = [], resolve = []
  const guard = watchSession(browser, () => new Promise(r => resolve.push(r)), s => states.push(s))
  browser.dispatchEvent(new Event('wound-splat-session-change'))
  resolve[1]({ id: 'b' })
  await tick()
  resolve[0]({ id: 'a' })
  await tick()
  assert.equal(states.at(-1).doctor.id, 'b')
  guard.dispose()
})

test('visibility and focus share the in-flight check when returning to a tab', async () => {
  const browser = environment(), requests = []
  const guard = watchSession(browser, () => new Promise(resolve => requests.push(resolve)), () => {})
  requests[0]({ id: 'doctor' })
  await tick()
  browser.document.visibilityState = 'hidden'
  browser.document.dispatchEvent(new Event('visibilitychange'))
  browser.document.visibilityState = 'visible'
  browser.document.dispatchEvent(new Event('visibilitychange'))
  browser.dispatchEvent(new Event('focus'))
  assert.equal(requests.length, 2)
  guard.dispose()
})

test('network failures fail closed and a disposed watcher cannot update the page', async () => {
  const browser = environment(), states = []
  const guard = watchSession(browser, async () => { throw new Error('Offline') }, s => states.push(s))
  await tick()
  assert.equal(states.at(-1).phase, 'error')
  guard.dispose()
  const count = states.length
  browser.dispatchEvent(new Event('focus'))
  await tick()
  assert.equal(states.length, count)
})

test('login/logout notify this tab and other tabs without storing profile data', () => {
  const browser = environment()
  let changes = 0
  browser.addEventListener('wound-splat-session-change', () => { changes++ })
  notifySessionChange(browser)
  assert.equal(changes, 1)
  assert.equal(browser.saved.key, 'wound-splat-session-change')
  assert.equal(typeof browser.saved.value, 'string')
})

test('authorization failures discard previously displayed clinical results, transient errors do not', () => {
  const data = { scans: ['private'] }
  for (const status of [401, 403, 404]) assert.equal(retainClinicalData(data, { status }), null)
  assert.equal(retainClinicalData(data, { status: 500 }), data)
})

test('only an authenticated user who did not just log out is redirected from login', () => {
  assert.equal(shouldRedirectAuthenticatedLogin('ready', false), true)
  assert.equal(shouldRedirectAuthenticatedLogin('ready', true), false)
  assert.equal(shouldRedirectAuthenticatedLogin('checking', false), false)
  assert.equal(shouldRedirectAuthenticatedLogin('signed-out', false), false)
})

test('patient portal and patient-scoped viewers do not require a clinician session', () => {
  assert.equal(isPatientPortalRoute('/patient', null), true)
  assert.equal(isPatientPortalRoute('/viewer/scan-1', '/patient?tab=history'), true)
  assert.equal(isPatientPortalRoute('/viewer/scan-1', '/dashboard'), false)
  assert.equal(isPatientPortalRoute('/viewer/scan-1', '//patient'), false)
  assert.equal(isPatientPortalRoute('/dashboard', '/patient'), false)
})
