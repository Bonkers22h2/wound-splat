// Explicit return destinations work on refresh/new tabs without relying on
// browser history, which might contain login, another patient, or another site.
export function reviewHref(patient, scan, baseline, view, wound) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries({ patient, scan, baseline, view, wound })) {
    if (value) query.set(key, value)
  }
  return '/longitudinal' + (query.size ? `?${query}` : '')
}

export function returnDestination(value, scanId, allowViewer = true) {
  const fallback = { href: reviewHref('', scanId), label: 'Back to Longitudinal' }
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\x00-\x20]/.test(value)) return fallback
  try {
    const url = new URL(value, 'https://local.invalid')
    if (url.origin !== 'https://local.invalid') return fallback
    const routes = {
      '/longitudinal': ['Back to Longitudinal', ['patient', 'scan', 'baseline', 'view', 'wound']],
      '/patient': ['Back to Patient Portal', ['patient', 'tab']],
      '/dashboard': ['Back to Dashboard', []],
      '/admin': ['Back to Clinical Workspace', ['tab']],
    }
    const route = routes[url.pathname]
    if (route) {
      const query = new URLSearchParams()
      for (const key of route[1]) if (url.searchParams.get(key)) query.set(key, url.searchParams.get(key))
      return { href: url.pathname + (query.size ? `?${query}` : ''), label: route[0] }
    }
    if (allowViewer && url.pathname === `/viewer/${encodeURIComponent(scanId)}`) {
      const parent = returnDestination(url.searchParams.get('returnTo'), scanId, false)
      return { href: standaloneHref('viewer', scanId, parent.href), label: 'Back to 3D viewer' }
    }
  } catch { /* Invalid destinations use the current scan's review. */ }
  return fallback
}

export function standaloneHref(screen, scanId, returnTo) {
  return `/${screen}/${encodeURIComponent(scanId)}?${new URLSearchParams({ returnTo })}`
}
