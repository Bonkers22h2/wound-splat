import { createSnapshotLoader } from './reviewSnapshot.mjs'

export function startWorkspacePolling(browser, { readStatus, readPatients, onStatus, onPatients, onError }) {
  const visible = () => browser.document.visibilityState === 'visible'
  let patientsPending = true
  let timer = null

  const status = createSnapshotLoader(
    async () => visible() ? { data: await readStatus() } : { notModified: true },
    onStatus,
    error => onError('status', error),
  )
  const patients = createSnapshotLoader(
    async () => {
      if (!visible()) return { notModified: true }
      patientsPending = false
      return { data: await readPatients() }
    },
    onPatients,
    error => onError('patients', error),
  )

  const stopTimer = () => {
    if (timer !== null) browser.clearInterval(timer)
    timer = null
  }
  const visibilityChanged = () => {
    stopTimer()
    if (!visible()) return
    void status.check()
    if (patientsPending) void patients.refresh()
    timer = browser.setInterval(status.check, 5000)
  }
  browser.document.addEventListener('visibilitychange', visibilityChanged)
  visibilityChanged()

  return {
    refreshStatus() {
      if (visible()) void status.refresh()
    },
    refreshPatients() {
      patientsPending = true
      if (visible()) void patients.refresh()
    },
    dispose() {
      stopTimer()
      browser.document.removeEventListener('visibilitychange', visibilityChanged)
      status.dispose()
      patients.dispose()
    },
  }
}
