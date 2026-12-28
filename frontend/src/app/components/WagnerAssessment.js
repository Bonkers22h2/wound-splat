'use client'

import { useEffect, useId, useState } from 'react'
import { wagnerApi } from '@/lib/api'
import { retainClinicalData } from '@/lib/sessionGuard.mjs'
import styles from './WagnerAssessment.module.css'

const OPTIONS = [
  'No open ulcer',
  'Superficial ulcer',
  'Deep ulcer reaching soft tissue',
  'Deep ulcer with deep infection',
  'Localized gangrene',
  'Extensive gangrene',
]

export default function WagnerAssessment({ scanId }) {
  const heading = useId()
  const [assessment, setAssessment] = useState(null)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let active = true
    wagnerApi.get(scanId).then(data => {
      if (!active) return
      setAssessment(data)
      setSelected(data.reviewed_grade == null ? '' : String(data.reviewed_grade))
    }).catch(err => {
      if (active) setError(err.message || 'Could not load the Wagner assessment.')
    })
    return () => { active = false }
  }, [scanId, retry])

  const update = async (action) => {
    if (busy) return
    setBusy(action)
    setError('')
    setNotice('')
    try {
      const data = action === 'estimate' ? await wagnerApi.estimate(scanId)
        : await wagnerApi.review(scanId, selected === '' ? null : Number(selected))
      setAssessment(data)
      if (action === 'review') {
        setSelected(data.reviewed_grade == null ? '' : String(data.reviewed_grade))
        setNotice('Clinician grade saved.')
      } else {
        setNotice('Photo-based estimate updated.')
      }
    } catch (err) {
      setAssessment(previous => retainClinicalData(previous, err))
      setError(err.message || 'Could not update the Wagner assessment.')
    } finally {
      setBusy('')
    }
  }

  const estimated = assessment?.estimated_grade
  const necrosis = assessment?.necrosis_eschar_percent
  const recorded = assessment?.reviewed_grade
  const savedSelection = recorded == null ? '' : String(recorded)

  return (
    <section className={styles.panel} aria-labelledby={heading} aria-busy={Boolean(busy)}>
      <h3 id={heading}>Wagner classification</h3>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {notice && <p role="status" className="helper">{notice}</p>}
      {assessment ? (
        <>
          <div className={styles.results}>
            <div><span>Photo-based estimate</span>
              <strong>{estimated == null ? (assessment.estimate_model ? 'No estimate available' : 'Not generated') : `Grade ${estimated}`}</strong>
            </div>
            {assessment.estimate_model && (
              <div>
                <span>Model-detected necrosis/eschar</span>
                <strong>{necrosis == null ? 'Unavailable' : necrosis === 0 ? 'Not detected'
                  : `Detected (${necrosis < 0.1 ? '<0.1' : necrosis.toFixed(1)}% of estimated wound area)`}</strong>
              </div>
            )}
            <div><span>Clinician-recorded grade</span>
              <strong>{recorded == null ? 'Not assessed' : `Grade ${recorded}`}</strong>
            </div>
          </div>
          <p className="helper">The experimental model estimates Grades 1–4. A necrosis/eschar finding does not confirm gangrene. Use your clinical findings to select the recorded grade.</p>
          <div className={styles.actions}>
            {assessment.can_estimate ? (
              <button className="btn btn-secondary" type="button" onClick={() => update('estimate')} disabled={Boolean(busy)}>
                {busy === 'estimate' ? 'Estimating…' : assessment.estimate_model ? 'Regenerate estimate' : 'Generate estimate'}
              </button>
            ) : <p className="helper">Photo estimates are unavailable on this server.</p>}
            <form onSubmit={event => { event.preventDefault(); update('review') }} className={styles.form}>
              <label>
                <span>Clinician grade</span>
                <select className="select" value={selected} onChange={event => setSelected(event.target.value)} disabled={Boolean(busy)}>
                  <option value="">Not assessed</option>
                  {OPTIONS.map((description, grade) => (
                    <option key={grade} value={grade}>Grade {grade} · {description}</option>
                  ))}
                </select>
              </label>
              <button className="btn btn-primary" type="submit" disabled={Boolean(busy) || selected === savedSelection}>
                {busy === 'review' ? 'Saving…' : 'Save grade'}
              </button>
            </form>
          </div>
        </>
      ) : error ? (
        <button className="btn btn-secondary" type="button" onClick={() => { setError(''); setRetry(value => value + 1) }}>Retry</button>
      ) : <p role="status">Loading Wagner assessment…</p>}
    </section>
  )
}
