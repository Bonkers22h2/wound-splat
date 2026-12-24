import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInThisContext } from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import * as longitudinal from './longitudinal.mjs'

const require = createRequire(import.meta.url)
const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const clinician = {
  id: 'clinician-1', fullName: 'Test Clinician', email: 'test@example.com',
  role: 'clinician', clinic: 'Metro Care Clinic',
}
let session = clinician
let search = new URLSearchParams()
let renderedLinks = []
const modules = new Map()

// Render the real components without starting Next or touching the user's database.
// Only the router context and authenticated profile need test substitutes.
function loadComponent(filename) {
  if (modules.has(filename)) return modules.get(filename).exports
  const loadedModule = { exports: {} }
  modules.set(filename, loadedModule)
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename.replace(/\.m?js$/, '.jsx'),
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020, esModuleInterop: true,
    },
  })
  const localRequire = (specifier) => {
    if (specifier === 'next/link') return function CapturedLink(props) {
      renderedLinks.push(props)
      return createElement(require('next/link').default, props)
    }
    if (specifier.endsWith('.module.css')) return { default: new Proxy({}, { get: (_, key) => String(key) }), __esModule: true }
    if (specifier === '@/lib/longitudinal.mjs') return longitudinal
    if (specifier === 'next/navigation') return { usePathname: () => '/dashboard', useRouter: () => ({}), useSearchParams: () => search, useParams: () => ({ scanId: 'actual-scan' }) }
    if (specifier === '@/lib/auth') return {
      getSessionSnapshot: () => session,
      getServerSessionSnapshot: () => session,
      subscribeAuth: () => () => {},
    }
    if (specifier.startsWith('.') || specifier.startsWith('@/')) {
      const path = specifier.startsWith('@/')
        ? resolve(srcRoot, specifier.slice(2))
        : resolve(dirname(filename), specifier)
      const resolved = /\.(m?js|tsx?)$/.test(path) ? path
        : ['.js', '.ts', '.tsx'].map(ext => path + ext).find(candidate => existsSync(candidate))
      return loadComponent(resolved)
    }
    return require(specifier)
  }
  runInThisContext(`(function(require, module, exports) {${outputText}\n})`, { filename })(localRequire, loadedModule, loadedModule.exports)
  return loadedModule.exports
}

const Navbar = loadComponent(resolve(srcRoot, 'app/components/Navbar.js')).default
const Dashboard = loadComponent(resolve(srcRoot, 'app/dashboard/page.js')).default

test('signup asks for an email before a password and sign-in links to recovery', () => {
  const Signup = loadComponent(resolve(srcRoot, 'app/signup/page.js')).default
  const Login = loadComponent(resolve(srcRoot, 'app/login/page.js')).default
  const signup = renderToStaticMarkup(createElement(Signup))
  const login = renderToStaticMarkup(createElement(Login))
  assert.match(signup, /Send verification code/)
  assert.doesNotMatch(signup, /name="password"/)
  assert.match(login, /href="\/forgot-password"/)
})

test('recovery starts with an email address and does not ask for a password yet', () => {
  const Recovery = loadComponent(resolve(srcRoot, 'app/forgot-password/page.js')).default
  const markup = renderToStaticMarkup(createElement(Recovery))
  assert.match(markup, /Send recovery code/)
  assert.match(markup, /type="email"/)
  assert.doesNotMatch(markup, /type="password"/)
})

test('existing users without a verified email can find the verification flow', () => {
  const before = session
  session = { ...clinician, emailVerified: false }
  try {
    const markup = renderToStaticMarkup(createElement(Dashboard))
    assert.match(markup, /Verify your email/)
  } finally {
    session = before
  }
})

test('comparison uses actual calibrated measurements and exposes clear deltas', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  const scans = [
    { id: 'a', created_at: '2026-12-01T00:00:00Z', measurements: { scale_calibrated: true, volume_cm3: 2, max_depth_mm: 3 } },
    { id: 'b', created_at: '2026-12-11T00:00:00Z', measurements: { scale_calibrated: true, volume_cm3: 4, max_depth_mm: 2 } },
  ]
  const markup = renderToStaticMarkup(createElement(ReviewContent, { patient: { id: 'p' }, scans }))
  assert.match(markup, /Cavity Volume/)
  assert.match(markup, /Max Depth/)
  assert.match(markup, /2\.00 cm³/)
  assert.match(markup, /4\.00 cm³/)
  assert.match(markup, /Increase/)
  assert.match(markup, /Decrease/)
  assert.doesNotMatch(markup, /class="delta negative"/)
})

test('wound progression shows all three measurements in separate charts', () => {
  const { MetricTrendCharts } = loadComponent(resolve(srcRoot, 'app/longitudinal/MetricTrendChart.js'))
  const scans = [
    { id: 'a', created_at: '2026-12-01T00:00:00Z', measurements: {
      scale_calibrated: true, volume_cm3: 2, surface_area_cm2: 3, max_depth_mm: 4,
    } },
    { id: 'b', created_at: '2026-12-11T00:00:00Z', measurements: {
      scale_calibrated: true, volume_cm3: 4, surface_area_cm2: 5, max_depth_mm: 2,
    } },
  ]
  const markup = renderToStaticMarkup(createElement(MetricTrendCharts, { scans }))

  assert.match(markup, /class="trend-metric-grid"/)
  assert.match(markup, /Volume \(cm³\)/)
  assert.match(markup, /Surface area \(cm²\)/)
  assert.match(markup, /Maximum depth \(mm\)/)
  assert.equal((markup.match(/class="trend-chart"/g) || []).length, 3)
  assert.equal((markup.match(/<svg /g) || []).length, 3)
  assert.match(markup, /dates align across charts/)
})

test('comparison selectors live in the context panel without the visit-circle timeline', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  const scans = [
    { id: 'a', created_at: '2026-12-01T00:00:00Z' },
    { id: 'b', created_at: '2026-12-11T00:00:00Z' },
  ]
  const markup = renderToStaticMarkup(createElement(ReviewContent, { patient: { id: 'p' }, scans }))
  const contextStart = markup.indexOf('class="comparisonContext"')
  const selectorsStart = markup.indexOf('class="scan-selectors contextSelectors"')
  const contextEnd = markup.indexOf('</section>', contextStart)

  assert.notEqual(contextStart, -1)
  assert.ok(selectorsStart > contextStart && selectorsStart < contextEnd)
  assert.doesNotMatch(markup, /timeline-node|timeline-track/)
  assert.match(markup, /aria-label="Baseline scan"[^>]*list="baseline-scan-options"/)
  assert.match(markup, /aria-label="Current scan"[^>]*list="current-scan-options"/)
  assert.match(markup, /<datalist id="baseline-scan-options">/)
  assert.match(markup, /<datalist id="current-scan-options">/)
  assert.doesNotMatch(markup, /<select aria-label="(?:Baseline|Current) scan"/)
})

test('clinic branding is configurable in navbar and dashboard without using cached clinic text', () => {
  process.env.NEXT_PUBLIC_CLINIC_NAME = 'Test Community Clinic'
  modules.clear()
  const Nav = loadComponent(resolve(srcRoot, 'app/components/Navbar.js')).default
  const Dash = loadComponent(resolve(srcRoot, 'app/dashboard/page.js')).default
  assert.match(renderToStaticMarkup(createElement(Nav)), /Test Community Clinic/)
  assert.match(renderToStaticMarkup(createElement(Dash)), /Test Community Clinic/)
  delete process.env.NEXT_PUBLIC_CLINIC_NAME
  modules.clear()
})

test('longitudinal opens the scan-comparison screen while keeping wound management controls', () => {
  const Page = loadComponent(resolve(srcRoot, 'app/longitudinal/page.tsx')).default
  const markup = renderToStaticMarkup(createElement(Page))
  assert.match(markup, /<h1[^>]*>Wound progress<\/h1>/)
  assert.match(markup, /Select patient and tracked wound/)
  assert.match(markup, /New wound/)
  assert.match(markup, /Refresh/)
  assert.doesNotMatch(markup, /Preview sample data|Maria Santos|PT-001|WS-00/)
  assert.doesNotMatch(markup, /<h1[^>]*>Scan comparison<\/h1>/)
})

test('longitudinal patient selector is searchable with autocomplete suggestions', () => {
  const Page = loadComponent(resolve(srcRoot, 'app/longitudinal/page.tsx')).default
  const markup = renderToStaticMarkup(createElement(Page))
  assert.match(markup, /aria-label="Patient"[^>]*list="patient-search-options"/)
  assert.match(markup, /<datalist id="patient-search-options">/)
  assert.doesNotMatch(markup, /<select[^>]*aria-label="Patient"/)
})

test('saved demo measurements cannot populate the real comparison table or graph', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  const markup = renderToStaticMarkup(createElement(ReviewContent, {
    patient: { name: 'Test', id: 'p' },
    scans: [1, 2].map(i => ({ id: `s${i}`, measurements: { scale_calibrated: false,
      demo_preview: { synthetic: true, volume_cm3: 5 - i, max_depth_mm: 7 - i } } })),
  }))
  assert.doesNotMatch(markup, /Demo measurements|Show demo|Synthetic preview|3\.00 cm³/)
  assert.equal((markup.match(/<circle /g) || []).length, 0)
  assert.match(markup, /Measurement differences/)
  assert.match(markup, /Unavailable/)
  assert.match(markup, /Uncalibrated/)
})

test('live measurement and tissue values drive the comparison instead of stored demo values', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  const scans = [
    { id: 'real-first', created_at: '2026-12-01T00:00:00Z', measurements: { scale_calibrated: true, volume_cm3: 12.34, max_depth_mm: 6.7, demo_preview: { synthetic: true, volume_cm3: 999, max_depth_mm: 999 } } },
    { id: 'real-second', created_at: '2026-12-02T00:00:00Z', measurements: { scale_calibrated: true, volume_cm3: 7.89, max_depth_mm: 4.2, demo_preview: { synthetic: true, volume_cm3: 888, max_depth_mm: 888 } },
      tissue: { percentages: { granulation: 43.2, fibrin: 35.1, callus: 21.7 }, wound_fraction_of_box: 0.36 } },
  ]
  const markup = renderToStaticMarkup(createElement(ReviewContent, { patient: { id: 'p' }, scans }))
  assert.match(markup, /12\.34 cm³/)
  assert.match(markup, /7\.89 cm³/)
  assert.match(markup, /-4\.45 cm³/)
  assert.match(markup, /43\.2%/)
  assert.match(markup, /36\.0%/)
  assert.equal((markup.match(/<circle /g) || []).length, 0)
  assert.doesNotMatch(markup.replace(/<[^>]*>/g, ''), /\b999\b|\b888\b|Synthetic preview|Show demo/)

})

test('loading failures expose retry and stale-data warnings, while processing failures hide raw logs', () => {
  const { LoadError, ScanFailure } = loadComponent(resolve(srcRoot, 'app/components/LoadError.js'))
  const retry = renderToStaticMarkup(createElement(LoadError, { error: 'Connection unavailable', stale: true, onRetry: () => {} }))
  assert.match(retry, /role="alert"/)
  assert.match(retry, /Connection unavailable/)
  assert.match(retry, /Last loaded data/)
  assert.match(retry, /Retry/)
  assert.equal(renderToStaticMarkup(createElement(LoadError, { error: '' })), '')
  const failed = renderToStaticMarkup(createElement(ScanFailure, { scan: { status: 'failed', failure_message: 'Camera reconstruction failed. Try a steady recording.', error_message: 'private C:/records/patient' } }))
  assert.match(failed, /Camera reconstruction failed/)
  assert.doesNotMatch(failed, /private|C:\//)
})

test('standalone viewer makes measurement failures visible with retry', () => {
  const Sidebar = loadComponent(resolve(srcRoot, 'app/viewer/[scanId]/ViewerSidebar.js')).default
  const markup = renderToStaticMarkup(createElement(Sidebar, { scanId: 'actual-scan', measurements: null, measurementError: 'Measurements could not load.', onRetryMeasurements: () => {} }))
  assert.match(markup, /Measurements could not load/)
  assert.match(markup, /Retry/)
})

test('a calibrated scan with withheld geometry retains its calibration badge without plotting numbers', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  const markup = renderToStaticMarkup(createElement(ReviewContent, { patient: { id: 'p' }, scans: [{ id: 'withheld', scale_calibrated: true, measurements: null }] }))
  assert.match(markup, /contextCalibration calibrated/)
  assert.equal((markup.match(/<circle /g) || []).length, 0)
  assert.match(markup, /Unavailable/)
})

for (const [label, profile] of [['signed in', clinician], ['session still hydrating', null]]) {
  test(`brand opens the dashboard, not the login redirect (${label})`, () => {
    session = profile
    const markup = renderToStaticMarkup(createElement(Navbar))
    const brand = [...markup.matchAll(/<a\b[^>]*>/g)].map(match => match[0])
      .find(tag => /class="brand"/.test(tag))
    assert.ok(brand, 'Brand link must be present')
    assert.match(brand, /href="\/dashboard"/)
  })
}

test('signed-in dashboard offers exactly one logout control', () => {
  session = clinician
  const markup = renderToStaticMarkup(createElement(Dashboard))
  const logoutButtons = [...markup.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)]
    .filter(([, content]) => /\b(log out|sign out)\b/i.test(content.replace(/<[^>]*>/g, '')))
  assert.equal(logoutButtons.length, 1)
})

test('longitudinal empty state asks for a real scan rather than displaying fixtures', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  const markup = renderToStaticMarkup(createElement(ReviewContent, { patient: { name: 'Real Patient', id: 'p1' }, scans: [] }))
  assert.match(markup, /No completed scans/)
  assert.doesNotMatch(markup, /Maria Santos|WS-00|Aligned preview/)
})

test('one real scan has an embedded viewer and tissue controls but no fake comparison', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  const markup = renderToStaticMarkup(createElement(ReviewContent, {
    patient: { name: 'Real Patient', id: 'p1' },
    scans: [{ id: 'actual-scan', created_at: '2026-11-27T10:00:00Z', status: 'rendered', measurements: null, tissue: null }],
  }))
  assert.match(markup, /second completed scan/i)
  assert.match(markup, /href="\/viewer\/actual-scan\?returnTo=/)
  assert.match(markup, /Analyse tissue/)
  assert.match(markup, /Unavailable/)
  assert.doesNotMatch(markup, /4\.92|Maria Santos|Aligned preview/)
})

test('standalone tissue returns to its originating longitudinal selection', () => {
  search = new URLSearchParams({ returnTo: '/longitudinal?patient=p1&scan=actual-scan&baseline=old&view=3d' })
  const Page = loadComponent(resolve(srcRoot, 'app/tissue/[scanId]/page.js')).default
  const markup = renderToStaticMarkup(createElement(Page))
  assert.match(markup, /href="\/longitudinal\?patient=p1&amp;scan=actual-scan&amp;baseline=old&amp;view=3d"/)
  assert.match(markup, /Back to Longitudinal/)
  search = new URLSearchParams()
})

test('viewer has a visible contextual return before its measurements and preserves nested tissue return', () => {
  search = new URLSearchParams({ returnTo: '/dashboard' })
  const Page = loadComponent(resolve(srcRoot, 'app/viewer/[scanId]/page.js')).default
  const markup = renderToStaticMarkup(createElement(Page))
  assert.ok(markup.indexOf('Back to Dashboard') < markup.indexOf('3D Wound View'))
  const tissueLink = [...markup.matchAll(/href="([^"]+)"/g)].map(m => m[1]).find(href => href.startsWith('/tissue/'))
  const target = new URL(tissueLink.replaceAll('&amp;', '&'), 'http://local')
  assert.equal(target.searchParams.get('returnTo'), '/viewer/actual-scan?returnTo=%2Fdashboard')
  search = new URLSearchParams()
})

test('directly opened standalone tissue has a scan-specific Longitudinal fallback', () => {
  const Page = loadComponent(resolve(srcRoot, 'app/tissue/[scanId]/page.js')).default
  const markup = renderToStaticMarkup(createElement(Page))
  assert.match(markup, /href="\/longitudinal\?scan=actual-scan"/)
})

test('register-patient deep link opens the form rather than the processing queue', () => {
  search = new URLSearchParams({ tab: 'register' })
  const Admin = loadComponent(resolve(srcRoot, 'app/admin/page.js')).default
  const markup = renderToStaticMarkup(createElement(Admin))
  assert.match(markup, /id="patient-name"/)
  assert.match(markup, /Create patient record/)
  search = new URLSearchParams()
})

test('patient deep links resolve the patient rather than asking for their code again', () => {
  search = new URLSearchParams({ patient: 'p1', tab: 'upload' })
  const Portal = loadComponent(resolve(srcRoot, 'app/patient/page.js')).default
  const markup = renderToStaticMarkup(createElement(Portal))
  assert.match(markup, /Loading patient/)
  assert.doesNotMatch(markup, /Access my scans/)
  search = new URLSearchParams()
})

test('return to Longitudinal restores the chosen baseline and 3D tab', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  const markup = renderToStaticMarkup(createElement(ReviewContent, {
    patient: { id: 'p' }, scans: ['a', 'b', 'c'].map(id => ({ id })),
    preferredScanId: 'c', baselineId: 'a', initialView: '3d',
  }))
  assert.match(markup, /aria-label="Baseline scan"[^>]*value="Visit 1 · Date unavailable"/)
  assert.match(markup, /aria-selected="true"[^>]*>Single scan &amp; tissue/)
  const href = [...markup.matchAll(/href="([^"]+)"/g)].map(m => m[1]).find(value => value.startsWith('/tissue/c'))
  assert.equal(new URL(href, 'http://local').searchParams.get('returnTo'), '/longitudinal?patient=p&scan=c&baseline=a&view=3d')
})

test('leaving for standalone review saves the selection in browser-back history', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  renderedLinks = []
  renderToStaticMarkup(createElement(ReviewContent, {
    patient: { id: 'p' }, scans: [{ id: 'a' }, { id: 'b' }], initialView: '3d',
  }))
  const links = renderedLinks.filter(link => /^\/(viewer|tissue)\//.test(link.href))
  assert.equal(links.length, 2)
  const previousWindow = globalThis.window
  const writes = []
  globalThis.window = { history: { replaceState: (...args) => writes.push(args) } }
  try {
    for (const link of links) {
      assert.equal(typeof link.onNavigate, 'function')
      link.onNavigate()
    }
    assert.deepEqual(writes, [
      [null, '', '/longitudinal?patient=p&scan=b&baseline=a&view=3d'],
      [null, '', '/longitudinal?patient=p&scan=b&baseline=a&view=3d'],
    ])
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})
