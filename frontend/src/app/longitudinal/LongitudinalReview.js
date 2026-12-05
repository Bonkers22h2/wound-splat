'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import Navbar from '../components/Navbar'
import { patientApi, scanApi, tissueApi } from '@/lib/api'
import { clearSession } from '@/lib/auth'
import { loadPatientHistory } from '@/lib/longitudinal.mjs'
import { createHistoryGuard } from '@/lib/reviewLifecycle.mjs'
import { retainClinicalData } from '@/lib/sessionGuard.mjs'
import { ReviewContent } from './ReviewContent'
import styles from './longitudinal.module.css'

export default function LongitudinalReview() {
  const router = useRouter()
  const params = useSearchParams()
  const preferredScanId = params.get('scan') || ''
  const requestedPatient = params.get('patient') || ''
  const [patients, setPatients] = useState(null)
  const [patientId, setPatientId] = useState('')
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const list = await patientApi.list()
        const selectedScan = preferredScanId ? await scanApi.get(preferredScanId) : null
        if (!active) return
        const requested = selectedScan?.patient_id || requestedPatient
        if (requested && !list.some(p => p.id === requested)) throw new Error('Requested patient is unavailable.')
        setPatients(list)
        setPatientId(current => requested || (list.some(p => p.id === current) ? current : list[0]?.id || ''))
        setError('')
      } catch (err) {
        if (!active) return
        setPatients(current => retainClinicalData(current, err))
        if ([401, 403, 404].includes(err.status)) setPatientId('')
        if (err.status === 401) {
          clearSession()
          router.replace(`/login?reason=expired&next=${encodeURIComponent('/longitudinal' + (params.toString() ? '?' + params.toString() : ''))}`)
        } else setError(err.message || 'Could not load patients.')
      }
    }
    load()
    return () => { active = false }
  }, [preferredScanId, requestedPatient, router, params, refresh])

  const patient = patients?.find(p => p.id === patientId)
  return <><Navbar /><main className="longitudinal-page"><div className="longitudinal-container">
    <header className="long-header"><div><div className="long-eyebrow">Longitudinal wound monitoring</div><h1>Scan comparison</h1></div>
      <div className={styles.actions}>
        {patients?.length > 0 && <label className={styles.patientSelect}>Patient
          <select className="select" aria-label="Patient" value={patientId} onChange={e => {
            setPatientId(e.target.value)
            router.replace(`/longitudinal?patient=${encodeURIComponent(e.target.value)}`)
          }}>{patients.map(p => <option key={p.id} value={p.id}>{p.name} · {p.patient_code}</option>)}</select>
        </label>}
        <button className="btn btn-secondary" onClick={() => setRefresh(v => v + 1)}>Refresh</button>
      </div>
    </header>
    {error && <div className="notice notice-error" role="alert">{error}</div>}
    {!patients && !error && <div className="analysis-card empty" role="status">Loading patients…</div>}
    {patients?.length === 0 && <div className="analysis-card empty"><strong>No patients registered</strong><Link href="/admin?tab=register" className="btn btn-primary">Register a patient</Link></div>}
    {patient && <PatientReview key={patient.id} patient={patient} preferredScanId={preferredScanId} refresh={refresh} />}
  </div></main></>
}

export function PatientReview({ patient, preferredScanId = '', refresh = 0, woundId }) {
  const router = useRouter()
  const params = useSearchParams()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const historyGuard = useRef(createHistoryGuard())
  useEffect(() => {
    let active = true
    let busy = false
    const load = async () => {
      if (busy) return
      busy = true
      const revision = historyGuard.current.capture()
      try {
        const history = await loadPatientHistory(patient.id, { ...scanApi, tissue: tissueApi.get }, woundId)
        if (active && historyGuard.current.accepts(revision)) { setData(history); setError('') }
      } catch (err) {
        if (!active) return
        setData(current => retainClinicalData(current, err))
        if (err.status === 401) {
          clearSession()
          router.replace(`/login?reason=expired&next=${encodeURIComponent(`/longitudinal?patient=${patient.id}`)}`)
        } else setError(err.message || 'Could not refresh scan history.')
      } finally { busy = false }
    }
    load()
    const interval = setInterval(load, 15000)
    return () => { active = false; clearInterval(interval) }
  }, [patient.id, router, refresh, woundId])

  return <>
    {error && <div className="notice notice-error" role="alert">{error} {data && 'Showing the last loaded data.'}</div>}
    {!data && !error && <div className="analysis-card empty" role="status">Loading actual scan results…</div>}
    {data && <>
      {(data.pending > 0 || data.failed > 0) && <p className={styles.notice}>{data.pending} scan(s) processing or queued · {data.failed} failed. <Link href="/admin">Open Clinical Workspace</Link></p>}
      <ReviewContent key={`${preferredScanId}-${params.get('baseline')}-${params.get('view')}`} patient={patient} woundId={woundId} scans={data.scans} preferredScanId={preferredScanId} baselineId={params.get('baseline')} initialView={params.get('view')} onTissueSaved={(id, tissue) => {
        historyGuard.current.invalidate()
        setData(current => ({ ...current, scans: current.scans.map(scan => scan.id === id ? { ...scan, tissue } : scan) }))
      }} />
    </>}
  </>
}
