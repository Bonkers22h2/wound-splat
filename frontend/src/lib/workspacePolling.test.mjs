import assert from 'node:assert/strict'
import test from 'node:test'
import { startWorkspacePolling } from './workspacePolling.mjs'

const settle = () => new Promise(resolve => setImmediate(resolve))

function fakeBrowser(initialVisibility = 'visible') {
  const document = new EventTarget()
  document.visibilityState = initialVisibility
  let timer = null
  return {
    document,
    setInterval(callback, delay) {
      assert.equal(timer, null)
      assert.equal(delay, 5000)
      timer = callback
      return 1
    },
    clearInterval() { timer = null },
    tick() { return timer?.() },
    changeVisibility(state) {
      document.visibilityState = state
      document.dispatchEvent(new Event('visibilitychange'))
    },
  }
}

test('workspace refreshes scan status only while visible and loads patient records on demand', async () => {
  const browser = fakeBrowser('hidden')
  const requests = []
  const controller = startWorkspacePolling(browser, {
    readStatus: async () => requests.push('status'),
    readPatients: async () => requests.push('patients'),
    onStatus: () => {},
    onPatients: () => {},
    onError: (_, error) => assert.ifError(error),
  })
  await browser.tick()
  assert.deepEqual(requests, [])

  browser.changeVisibility('visible')
  await settle()
  await browser.tick()
  await browser.tick()
  assert.deepEqual(requests, ['status', 'patients', 'status', 'status'])

  browser.changeVisibility('hidden')
  await browser.tick()
  assert.equal(requests.length, 4)
  browser.changeVisibility('visible')
  await settle()
  assert.deepEqual(requests.slice(4), ['status'])

  browser.changeVisibility('hidden')
  controller.refreshPatients()
  await settle()
  assert.equal(requests.length, 5)
  browser.changeVisibility('visible')
  await settle()
  assert.deepEqual(requests.slice(5), ['status', 'patients'])
  controller.dispose()
  await browser.tick()
  browser.changeVisibility('visible')
  assert.equal(requests.length, 7)
})

test('slow scan status requests are shared across timer ticks and tab returns', async () => {
  const browser = fakeBrowser()
  let finish
  let calls = 0
  const controller = startWorkspacePolling(browser, {
    readStatus: () => {
      calls++
      return new Promise(resolve => { finish = resolve })
    },
    readPatients: async () => [],
    onStatus: () => {},
    onPatients: () => {},
    onError: (_, error) => assert.ifError(error),
  })
  void browser.tick()
  browser.changeVisibility('hidden')
  browser.changeVisibility('visible')
  void browser.tick()
  assert.equal(calls, 1)
  finish([])
  await settle()
  void browser.tick()
  assert.equal(calls, 2)
  finish([])
  controller.dispose()
})
