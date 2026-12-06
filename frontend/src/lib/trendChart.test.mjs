import test from 'node:test'
import assert from 'node:assert/strict'

const scan = (id, day, value, calibrated = true) => ({ id, created_at: `2026-12-${String(day).padStart(2, '0')}T00:00:00Z`, measurements: { scale_calibrated: calibrated, volume_cm3: value } })

test('chart uses elapsed dates, preserves zero and leaves unavailable visits as gaps', async () => {
  const { metricPlot } = await import('./trendChart.mjs')
  const plot = metricPlot([scan('a', 1, 0), scan('b', 2, 9, false), scan('c', 11, 10)], 'volume_cm3')
  assert.deepEqual(plot.points.map(p => p.x), [50, 82, 370])
  assert.deepEqual(plot.points.map(p => p.y), [130, null, 20])
  assert.equal(plot.maximum, 10)
})

test('single visits and duplicate dates have finite coordinates without invented elapsed time', async () => {
  const { metricPlot } = await import('./trendChart.mjs')
  const single = metricPlot([scan('a', 1, 0)], 'volume_cm3')
  assert.equal(single.points[0].x, 210)
  assert.equal(single.maximum, 1)
  const duplicate = metricPlot([scan('a', 1, 2), scan('b', 1, 3)], 'volume_cm3')
  assert.deepEqual(duplicate.points.map(p => p.x), [210, 210])
  assert.equal(metricPlot([scan('bad', 99, 2)], 'volume_cm3').points[0].y, null)
})
