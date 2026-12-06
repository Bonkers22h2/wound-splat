import { assessmentDate, measurementValue } from './longitudinal.mjs'

export function metricPlot(scans, key) {
  const dates = scans.map(s => Date.parse(assessmentDate(s)))
  const validDates = dates.filter(Number.isFinite)
  const first = validDates.length ? Math.min(...validDates) : null
  const last = validDates.length ? Math.max(...validDates) : null
  const values = scans.map((s, i) => Number.isFinite(dates[i]) ? measurementValue(s, key) : null)
  const highest = Math.max(0, ...values.filter(v => v !== null))
  const step = highest > 0 ? 10 ** Math.floor(Math.log10(highest)) : 1
  const maximum = highest > 0 ? Math.ceil(highest / step) * step : 1
  return { first, last, maximum, points: values.map((value, i) => ({
    date: Number.isFinite(dates[i]) ? dates[i] : null, value,
    x: first === last || !Number.isFinite(dates[i]) ? 210 : 50 + (dates[i] - first) / (last - first) * 320,
    y: value === null ? null : 130 - value / maximum * 110,
  })) }
}
