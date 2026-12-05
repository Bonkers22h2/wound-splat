import test from 'node:test'
import assert from 'node:assert/strict'

test('wound context survives standalone navigation and return', () => {
  const href = reviewHref('p', 'b', 'a', '3d', 'w')
  assert.equal(href, '/longitudinal?patient=p&scan=b&baseline=a&view=3d&wound=w')
  assert.equal(returnDestination(href, 'b').href, href)
})
import { returnDestination, standaloneHref, reviewHref } from './scanNavigation.mjs'

test('return paths reject external, executable, unrelated and cross-scan viewer URLs', () => {
  for (const value of ['https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '/login', '/api/auth/logout', '/viewer/other', '/tissue/s1']) {
    assert.equal(returnDestination(value, 's1').href, '/longitudinal?scan=s1')
  }
  assert.equal(returnDestination('/patient?patient=p&tab=history', 's1').href, '/patient?patient=p&tab=history')
})

test('nested viewer return preserves its origin without circular tissue navigation', () => {
  const viewer = standaloneHref('viewer', 's1', '/longitudinal?patient=p&scan=s1&baseline=s0&view=3d')
  const tissue = standaloneHref('tissue', 's1', viewer)
  const back = returnDestination(new URL(tissue, 'http://local').searchParams.get('returnTo'), 's1')
  assert.equal(back.href, viewer)
  assert.equal(back.label, 'Back to 3D viewer')
  assert.equal(returnDestination(new URL(viewer, 'http://local').searchParams.get('returnTo'), 's1').label, 'Back to Longitudinal')
})

test('longitudinal return records patient, both selected scans and active view', () => {
  assert.equal(reviewHref('p', 'b', 'a', '3d'), '/longitudinal?patient=p&scan=b&baseline=a&view=3d')
})
