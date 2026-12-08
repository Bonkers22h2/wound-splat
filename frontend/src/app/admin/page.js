'use client'
import { useEffect, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import Navbar from '../components/Navbar'
import { ScanFailure } from '../components/LoadError'
import { Icon } from '../components/Icons'
import { extractErrorMessage, patientApi, scanApi } from '@/lib/api'
import {
  clearSession,
  getServerSessionSnapshot,
  getSessionSnapshot,
  subscribeAuth,
} from '@/lib/auth'

const ITEMS_PER_PAGE = 5

function PaginationControls({ label, page, pageCount, onPageChange }) {
  return (
    <nav className="dashboard-pagination" aria-label={`${label} pagination`}>
      <button
        type="button"
        className="dashboard-pagination-button"
        onClick={() => onPageChange(page - 1)}
        disabled={page <= 1}
      >
        Previous
      </button>
      <span>Page {page} of {pageCount}</span>
      <button
        type="button"
        className="dashboard-pagination-button"
        onClick={() => onPageChange(page + 1)}
        disabled={page >= pageCount}
      >
        Next
      </button>
    </nav>
  )
}

export default function AdminPage() {
  const router = useRouter()
  const params = useSearchParams()
  const session = useSyncExternalStore(
    subscribeAuth,
    getSessionSnapshot,
    getServerSessionSnapshot
  )

  const [queue, setQueue] = useState([])
  const [patients, setPatients] = useState([])
  const [summary, setSummary] = useState(null)
  const [newPatient, setNewPatient] = useState({ name: '', patient_code: '' })
  const [message, setMessage] = useState('')
  const [messageIsError, setMessageIsError] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const tab = ['queue', 'patients', 'register'].includes(params.get('tab')) ? params.get('tab') : 'queue'
  const setTab = value => router.push(`/admin?tab=${value}`, { scroll: false })
  const [query, setQuery] = useState('')
  const [selectedPatient, setSelectedPatient] = useState(null)
  const [queuePage, setQueuePage] = useState(1)
  const [patientPage, setPatientPage] = useState(1)

  const createPatient = async () => {
    if (!newPatient.name.trim() || !newPatient.patient_code.trim()) return
    setMessage('')
    setMessageIsError(false)
    try {
      const res = await patientApi.create(newPatient)
      if (res.status === 401) {
        clearSession()
        router.replace('/login?reason=expired&next=/admin')
        return
      }
      const body = await res.json().catch(() => null)
      if (res.ok) {
        setMessage(`Patient ${body?.patient_code || newPatient.patient_code.trim()} created successfully.`)
        setNewPatient({ name: '', patient_code: '' })
        setPatientPage(1)
        setRefreshTick(t => t + 1)
      } else {
        setMessageIsError(true)
        setMessage(extractErrorMessage(body, 'Error creating patient.'))
      }
    } catch {
      setMessageIsError(true)
      setMessage('Could not connect to the server.')
    }
  }

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const [nextSummary, nextQueue, nextPatients] = await Promise.all([
          scanApi.adminSummary(),
          scanApi.adminQueue(),
          patientApi.list(),
        ])
        if (!active) return
        setSummary(nextSummary)
        setQueue(Array.isArray(nextQueue) ? nextQueue : [])
        setPatients(Array.isArray(nextPatients) ? nextPatients : [])
        setLoadError('')
      } catch (err) {
        if (!active) return
        if (err?.status === 401) {
          clearSession()
          router.replace('/login?reason=expired&next=/admin')
          return
        }
        setLoadError(err?.message || 'Could not load clinical workspace data.')
      }
    }
    load()
    const interval = setInterval(load, 5000)
    return () => {
      active = false
      clearInterval(interval)
    }
  }, [router, refreshTick])

  const processing = summary?.processing_status?.processing ?? queue.filter(s => s.status === 'processing').length
  const rendered = summary?.assessment_summary?.completed ?? queue.filter(s => s.status === 'rendered').length
  const queued = summary?.processing_status?.queued ?? queue.filter(s => s.status === 'queued').length
  const patientCount = summary?.patient_count ?? patients.length

  const patientMap = new Map(patients.map(p => [p.id, p]))
  const filteredPatients = patients.filter(p =>
    `${p.name} ${p.patient_code}`.toLowerCase().includes(query.toLowerCase())
  )
  const visibleQueue = selectedPatient
    ? queue.filter(scan => scan.patient_id === selectedPatient.id)
    : queue
  const latestQueue = [...visibleQueue].sort((a, b) => {
    const aCreated = Date.parse(a.created_at || '')
    const bCreated = Date.parse(b.created_at || '')
    return (Number.isNaN(bCreated) ? 0 : bCreated) - (Number.isNaN(aCreated) ? 0 : aCreated)
  })
  const queuePageCount = Math.max(1, Math.ceil(latestQueue.length / ITEMS_PER_PAGE))
  const patientPageCount = Math.max(1, Math.ceil(filteredPatients.length / ITEMS_PER_PAGE))
  const currentQueuePage = Math.min(queuePage, queuePageCount)
  const currentPatientPage = Math.min(patientPage, patientPageCount)
  const pagedQueue = latestQueue.slice(
    (currentQueuePage - 1) * ITEMS_PER_PAGE,
    currentQueuePage * ITEMS_PER_PAGE
  )
  const pagedPatients = filteredPatients.slice(
    (currentPatientPage - 1) * ITEMS_PER_PAGE,
    currentPatientPage * ITEMS_PER_PAGE
  )

  return (
    <>
      <Navbar />
      <main className="page">
        <div className="page-container">
          <div className="page-header">
            <div>
              <div className="eyebrow">Clinical workspace</div>
              <h1 className="page-title">{session ? `Welcome, ${session.fullName}` : 'Clinical workspace'}</h1>
              <p className="page-subtitle">Monitor scans, manage patient records, and register new patients.</p>
            </div>
          </div>

          {loadError && (
            <div className="dashboard-banner notice notice-error" role="alert" style={{ marginBottom: '18px' }}>
              <div><strong>Could not load workspace data</strong><span> · {loadError}</span></div>
              <button type="button" className="btn btn-secondary" onClick={() => setRefreshTick(t => t + 1)}>Retry</button>
            </div>
          )}

          <div className="grid-4" style={{ marginBottom: '18px' }}>
            <Stat label="In processing" value={processing} meta="Active reconstruction" tone="var(--blue)" icon="activity" />
            <Stat label="Queued" value={queued} meta="Waiting to start" tone="var(--text)" icon="clock" />
            <Stat label="Completed" value={rendered} meta="Ready for review" tone="var(--teal)" icon="check" />
            <Stat label="Patients" value={patientCount} meta="Registered records" tone="var(--heading)" icon="patient" />
          </div>

          <div className="tabs" role="tablist" aria-label="Workspace sections" style={{ marginBottom: '18px' }}>
            {[
              ['queue', 'activity', 'Processing queue'],
              ['patients', 'patient', 'Patients'],
              ['register', 'plus', 'Register patient'],
            ].map(([key, icon, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`tab ${tab === key ? 'active' : ''}`}
                onClick={() => setTab(key)}
              >
                <Icon name={icon} size={15} />
                {label}
              </button>
            ))}
          </div>

          {tab === 'queue' && (
            <div className="card">
              <div className="card-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <h2 className="card-title">Processing queue</h2>
                  {selectedPatient && (
                    <span className="filter-chip">
                      <span>{selectedPatient.name} ({selectedPatient.patient_code})</span>
                      <button
                        type="button"
                        aria-label="Clear patient filter"
                        onClick={() => {
                          setSelectedPatient(null)
                          setQueuePage(1)
                        }}
                      >
                        <Icon name="close" size={12} />
                      </button>
                    </span>
                  )}
                </div>
                <div className="dashboard-header-actions">
                  {latestQueue.length > 0 && (
                    <PaginationControls
                      label="Processing queue"
                      page={currentQueuePage}
                      pageCount={queuePageCount}
                      onPageChange={setQueuePage}
                    />
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setQueuePage(1)
                      setRefreshTick(t => t + 1)
                    }}
                    style={{ minHeight: '36px', padding: '7px 12px' }}
                  >
                    <Icon name="refresh" size={14} />
                    Refresh
                  </button>
                </div>
              </div>
              {visibleQueue.length === 0 ? (
                <div className="empty">
                  <div className="empty-icon"><Icon name="check" size={20} /></div>
                  <strong style={{ color: 'var(--heading)', marginBottom: '5px' }}>
                    {selectedPatient ? 'No scans for this patient' : 'No active scans'}
                  </strong>
                  <span className="helper">
                    {selectedPatient
                      ? 'Submitted scans for this patient will appear here.'
                      : 'New patient submissions will appear here.'}
                  </span>
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr><th>Patient</th><th>Video</th><th>Status</th><th>Progress</th><th>Submitted</th><th></th></tr>
                    </thead>
                    <tbody>
                      {pagedQueue.map(scan => {
                        const patient = patientMap.get(scan.patient_id)
                        return (
                          <tr key={scan.id}>
                            <td>
                              {patient ? (
                                <div>
                                  <strong style={{ display: 'block' }}>{patient.name}</strong>
                                  <span className="mono-code" style={{ fontSize: '12px' }}>{patient.patient_code}</span>
                                </div>
                              ) : (
                                <strong className="mono-code">{scan.patient_id?.slice(0, 8)}…</strong>
                              )}
                            </td>
                            <td>{scan.video_filename}</td>
                            <td><span className={`status status-${scan.status}`}>{scan.status}</span><ScanFailure scan={scan} /></td>
                            <td style={{ minWidth: '180px' }}>
                              {scan.status === 'processing' ? (
                                <>
                                  <div style={{ fontSize: '12px', color: 'var(--text)', marginBottom: '6px' }}>
                                    {scan.current_step_name ? `Step ${scan.current_step}/7 · ${scan.current_step_name}` : 'Starting…'}
                                  </div>
                                  <div className="progress-bar">
                                    <div style={{ width: `${scan.progress_percent || 0}%`, transition: 'width .5s ease' }} />
                                  </div>
                                </>
                              ) : '—'}
                            </td>
                            <td className="muted">{scan.created_at ? new Date(scan.created_at).toLocaleString() : '—'}</td>
                            <td>
                              {scan.status === 'rendered' ? (
                                <div className="assessment-actions">
                                  <Link href={`/longitudinal?scan=${encodeURIComponent(scan.id)}`} className="btn btn-secondary" style={{ minHeight: '34px', padding: '6px 10px', fontSize: '13px' }}>
                                    Review 3D
                                  </Link>
                                </div>
                              ) : ''}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'patients' && (
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">Patient records</h2>
                <div className="dashboard-header-actions">
                  <input
                    className="input"
                    style={{ maxWidth: '260px', height: '38px' }}
                    value={query}
                    onChange={e => {
                      setQuery(e.target.value)
                      setPatientPage(1)
                    }}
                    placeholder="Search name or code"
                    aria-label="Search patients by name or code"
                  />
                  {filteredPatients.length > 0 && (
                    <PaginationControls
                      label="Patient records"
                      page={currentPatientPage}
                      pageCount={patientPageCount}
                      onPageChange={setPatientPage}
                    />
                  )}
                </div>
              </div>
              {filteredPatients.length === 0 ? (
                <div className="empty">
                  <div className="empty-icon"><Icon name="search" size={20} /></div>
                  <strong style={{ color: 'var(--heading)', marginBottom: '5px' }}>
                    {query ? 'No matching patients' : 'No patients registered'}
                  </strong>
                  <span className="helper">
                    {query ? 'Try a different name or patient code.' : 'Register a patient to create a record.'}
                  </span>
                </div>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr><th>Patient</th><th>Code</th><th>Registered</th><th>Status</th><th></th></tr>
                    </thead>
                    <tbody>
                      {pagedPatients.map(p => (
                        <tr key={p.id}>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                              <span className="record-avatar">{p.name?.slice(0, 2).toUpperCase()}</span>
                              <strong>{p.name}</strong>
                            </div>
                          </td>
                          <td className="mono-code">{p.patient_code}</td>
                          <td className="muted">{p.created_at ? new Date(p.created_at).toLocaleDateString() : '—'}</td>
                          <td><span className="status status-rendered">Active</span></td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ minHeight: '34px', padding: '6px 10px', fontSize: '13px' }}
                              onClick={() => {
                                setSelectedPatient(p)
                                setQueuePage(1)
                                setTab('queue')
                              }}
                            >
                              View scans
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'register' && (
            <div className="card" style={{ maxWidth: '720px' }}>
              <div className="card-header"><h2 className="card-title">Register a patient</h2></div>
              <div className="card-body">
                <div className="grid-2" style={{ marginBottom: '16px' }}>
                  <div className="field">
                    <label className="label" htmlFor="patient-name">Full name</label>
                    <input
                      id="patient-name"
                      className="input"
                      placeholder="e.g. Juan dela Cruz"
                      value={newPatient.name}
                      onChange={e => setNewPatient({ ...newPatient, name: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="patient-code">Patient code</label>
                    <input
                      id="patient-code"
                      className="input"
                      placeholder="e.g. PT-002"
                      value={newPatient.patient_code}
                      onChange={e => setNewPatient({ ...newPatient, patient_code: e.target.value })}
                    />
                  </div>
                </div>
                <div className="notice notice-warning" style={{ marginBottom: '16px' }}>
                  Only register a patient after confirming clinic consent and identity.
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={createPatient}
                  disabled={!newPatient.name.trim() || !newPatient.patient_code.trim()}
                >
                  Create patient record
                </button>
                {message && (
                  <div
                    className={`notice ${messageIsError ? 'notice-error' : 'notice-success'}`}
                    role={messageIsError ? 'alert' : 'status'}
                    style={{ marginTop: '12px' }}
                  >
                    {message}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </>
  )
}

function Stat({ label, value, meta, tone, icon }) {
  return (
    <div className="metric-card">
      <div className="metric-head">
        <span>{label}</span>
        <span className="metric-icon" style={{ color: tone }}>
          <Icon name={icon} size={16} />
        </span>
      </div>
      <div className="metric-value" style={{ color: tone }}>{value}</div>
      <div className="metric-meta">{meta}</div>
    </div>
  )
}
