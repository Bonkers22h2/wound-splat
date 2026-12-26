const CHANGE = 'wound-splat-session-change'

export function isPatientPortalRoute(pathname, returnTo) {
  return pathname === '/patient' ||
    (pathname.startsWith('/viewer/') && returnTo?.split('?')[0] === '/patient')
}

export function notifySessionChange(browser = globalThis.window) {
  if (!browser) return
  // Only a change nonce is shared; never put profiles or session tokens here.
  try { browser.localStorage.setItem(CHANGE, `${Date.now()}-${Math.random()}`) } catch { /* Focus revalidation still works. */ }
  browser.dispatchEvent(new browser.Event(CHANGE))
}

export function watchSession(browser, readSession, onState) {
  let revision = 0
  let pendingRevision = null
  let disposed = false
  let doctor = null
  const conceal = () => onState({ phase: 'checking', doctor })
  const check = async () => {
    const request = ++revision
    pendingRevision = request
    conceal()
    try {
      const current = await readSession()
      if (disposed || request !== revision) return
      doctor = current
      onState({ phase: current ? 'ready' : 'signed-out', doctor })
    } catch (error) {
      if (disposed || request !== revision) return
      if (error.status === 401) {
        doctor = null
        onState({ phase: 'signed-out', doctor })
      } else onState({ phase: 'error', doctor: null })
    } finally {
      if (pendingRevision === request) pendingRevision = null
    }
  }
  const checkOnReturn = () => {
    if (browser.document.visibilityState !== 'hidden' && pendingRevision !== revision) check()
  }
  const storage = event => { if (event.key === CHANGE || event.key === null) check() }
  const visibility = () => {
    if (browser.document.visibilityState === 'hidden') { revision++; conceal() }
    else checkOnReturn()
  }
  const restored = event => { if (event.persisted) check() }
  browser.addEventListener(CHANGE, check)
  browser.addEventListener('storage', storage)
  browser.addEventListener('focus', checkOnReturn)
  browser.addEventListener('pageshow', restored)
  browser.document.addEventListener('visibilitychange', visibility)
  check()
  return {
    check,
    dispose() {
      disposed = true
      revision++
      browser.removeEventListener(CHANGE, check)
      browser.removeEventListener('storage', storage)
      browser.removeEventListener('focus', checkOnReturn)
      browser.removeEventListener('pageshow', restored)
      browser.document.removeEventListener('visibilitychange', visibility)
    },
  }
}

export function retainClinicalData(data, error) {
  return [401, 403, 404].includes(error.status) ? null : data
}

export function shouldRedirectAuthenticatedLogin(phase, loggedOut) {
  return phase === 'ready' && !loggedOut
}
