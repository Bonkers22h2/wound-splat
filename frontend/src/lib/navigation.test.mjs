import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
      return loadComponent(/\.m?js$/.test(path) ? path : `${path}.js`)
    }
    return require(specifier)
  }
  runInThisContext(`(function(require, module, exports) {${outputText}\n})`, { filename })(localRequire, loadedModule, loadedModule.exports)
  return loadedModule.exports
}

const Navbar = loadComponent(resolve(srcRoot, 'app/components/Navbar.js')).default
const Dashboard = loadComponent(resolve(srcRoot, 'app/dashboard/page.js')).default

test('saved demo measurements render labelled table and graph, with comparison export disabled', () => {
  const { ReviewContent } = loadComponent(resolve(srcRoot, 'app/longitudinal/ReviewContent.js'))
  const markup = renderToStaticMarkup(createElement(ReviewContent, {
    patient: { name: 'Test', id: 'p' },
    scans: [1, 2].map(i => ({ id: `s${i}`, measurements: { scale_calibrated: false,
      demo_preview: { synthetic: true, volume_cm3: 5 - i, max_depth_mm: 7 - i } } })),
  }))
  assert.match(markup, /Demo measurements — not actual scan results/)
  assert.match(markup, /Show actual measurements/)
  assert.match(markup, /3\.00 cm³/)
  assert.equal((markup.match(/<circle /g) || []).length, 4)
  assert.match(markup, /aria-label="Demo volume and depth/)
  assert.match(markup, /class="export-button" disabled=""/)
  assert.match(markup, /Uncalibrated/)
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
  assert.match(markup, /value="a" selected=""/)
  assert.match(markup, /aria-selected="true"[^>]*>3D \/ Tissue Preview/)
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
