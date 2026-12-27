'use client'
import ScanStatus from '../components/ScanStatus'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { clinicianData } from '@/lib/sessionData.mjs'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import Navbar from '../components/Navbar'
import { ScanFailure } from '../components/LoadError'
import { Icon } from '../components/Icons'
import { extractErrorMessage, patientApi, scanApi } from '@/lib/api'
import { startWorkspacePolling } from '@/lib/workspacePolling.mjs'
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

  const [queue, setQueue] = useState(() => clinicianData.peek('/scans/admin/queue') ?? [])
  const [patients, setPatients] = useState(() => clinicianData.peek('/patients') ?? [])
  const [summary, setSummary] = useState(() => clinicianData.peek('/scans/admin/summary') ?? null)
  const [newPatient, setNewPatient] = useState({ name: '', patient_code: '' })
  const [message, setMessage] = useState('')
  const [messageIsError, setMessageIsError] = useState(false)
  const [loadErrors, setLoadErrors] = useState({})
  const loadError = loadErrors.status || loadErrors.patients
  const tab = ['queue', 'patients', 'register'].includes(params.get('tab')) ? params.get('tab') : 'queue'
  const setTab = value => router.push(`/admin?tab=${value}`, { scroll: false })
  const polling = useRef(null)
  const previousTab = useRef(tab)
  const refreshWorkspace = () => {
    clinicianData.invalidate('/scans/admin/')
    clinicianData.invalidate('/patients')
    polling.current?.refreshStatus()
    polling.current?.refreshPatients()
  }
  const [query, setQuery] = useState('')
  const [selectedPatient, setSelectedPatient] = useState(null)
  const [queuePage, setQueuePage] = useState(1)
  const [patientPage, setPatientPage] = useState(1)
  const [portalCodePatient, setPortalCodePatient] = useState(null)
  const [portalCode, setPortalCode] = useState(null)
  const [portalCodeLoading, setPortalCodeLoading] = useState(false)
  const [portalCodeCopied, setPortalCodeCopied] = useState(false)
  const [portalCodeMessage, setPortalCodeMessage] = useState('')
  const [portalCodeError, setPortalCodeError] = useState('')
  const portalCodeTriggerRef = useRef(null)
  const portalCodeCloseRef = useRef(null)

  const generatePortalCode = async patient => {
    if (!portalCodePatient && typeof document !== 'undefined') {
      portalCodeTriggerRef.current = document.activeElement
    }
    setPortalCodePatient(patient)
    setPortalCode(null)
    setPortalCodeCopied(false)
    setPortalCodeMessage('')
    setPortalCodeError('')
    setPortalCodeLoading(true)
    try {
      const generated = await patientApi.generatePortalCode(patient.id)
      setPortalCode(generated)
      polling.current?.refreshPatients()
    } catch (err) {
      if (err?.status === 401) {
        clearSession()
        router.replace('/login?reason=expired&next=/admin')
        return
      }
      setPortalCodeError(err?.message || 'Could not generate an access code.')
    } finally {
      setPortalCodeLoading(false)
    }
  }

  const closePortalCode = () => {
    setPortalCodePatient(null)
    setPortalCode(null)
    setPortalCodeCopied(false)
    setPortalCodeMessage('')
    setPortalCodeError('')
  }

  const copyPortalCode = async () => {
    if (!portalCode?.code) return
    try {
      await navigator.clipboard.writeText(portalCode.code)
      setPortalCodeCopied(true)
      setPortalCodeError('')
    } catch {
      setPortalCodeError('Copy was unavailable. Select the code and copy it manually.')
    }
  }

  const revokePortalCode = async () => {
    if (!portalCodePatient) return
    setPortalCodeLoading(true)
    setPortalCodeError('')
    try {
      const result = await patientApi.revokePortalCode(portalCodePatient.id)
      setPortalCode(null)
      setPortalCodeMessage(result.revoked > 0
        ? 'Unused access code revoked.'
        : 'There was no unused code to revoke. A patient session that was already opened remains active until it expires.')
      setPortalCodeCopied(false)
      polling.current?.refreshPatients()
    } catch (err) {
      if (err?.status === 401) {
        clearSession()
        router.replace('/login?reason=expired&next=/admin')
        return
      }
      setPortalCodeError(err?.message || 'Could not revoke the access code.')
    } finally {
      setPortalCodeLoading(false)
    }
  }

  useEffect(() => {
    if (portalCodePatient) {
      const prevOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      portalCodeCloseRef.current?.focus()
      return () => {
        document.body.style.overflow = prevOverflow
      }
    }
    portalCodeTriggerRef.current?.focus?.()
  }, [portalCodePatient])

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
        refreshWorkspace()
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
    const controller = startWorkspacePolling(window, {
      readStatus: () => {
        const status = clinicianData.peek('/scans/admin/summary')?.processing_status
        const idle = status && status.queued === 0 && status.processing === 0
        return Promise.all([scanApi.adminSummary(idle ? 20_000 : undefined), scanApi.adminQueue(idle ? 20_000 : undefined)])
      },
      readPatients: patientApi.list,
      onStatus: ([nextSummary, nextQueue]) => {
        setSummary(nextSummary)
        setQueue(Array.isArray(nextQueue) ? nextQueue : [])
      },
      onPatients: nextPatients => setPatients(Array.isArray(nextPatients) ? nextPatients : []),
      onError: (source, err) => {
        if (err?.status === 401) {
          clearSession()
          router.replace('/login?reason=expired&next=/admin')
          return
        }
        if ([403, 404].includes(err?.status)) {
          if (source === 'patients') setPatients([])
          else { setSummary(null); setQueue([]) }
        }
        setLoadErrors(current => ({
          ...current,
          [source]: err ? err.message || 'Could not load clinical workspace data.' : '',
        }))
      },
    })
    polling.current = controller
    return () => {
      controller.dispose()
      polling.current = null
    }
  }, [router])

  useEffect(() => {
    if (tab === 'patients' && previousTab.current !== tab) polling.current?.refreshPatients()
    previousTab.current = tab
  }, [tab])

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
      {portalCodePatient && (
        <div
          className="modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !portalCodeLoading) {
              closePortalCode()
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="patient-access-code-title"
            onKeyDown={event => {
              if (event.key === 'Escape' && !portalCodeLoading) {
                closePortalCode()
                return
              }
              if (event.key === 'Tab') {
                const focusable = [...event.currentTarget.querySelectorAll('button:not([disabled]), input:not([disabled]), a[href]')]
                if (!focusable.length) {
                  event.preventDefault()
                  return
                }
                const first = focusable[0]
                const last = focusable[focusable.length - 1]
                if (event.shiftKey && document.activeElement === first) {
                  event.preventDefault()
                  last.focus()
                } else if (!event.shiftKey && document.activeElement === last) {
                  event.preventDefault()
                  first.focus()
                }
              }
            }}
            className="card modal-card"
            style={{ boxShadow: '0 24px 80px rgba(0,0,0,.28)' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: '12px' }}>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">Patient access</div>
                <h2 id="patient-access-code-title" className="card-title" style={{ fontSize: '20px', marginTop: '4px' }}>
                  {portalCode ? 'Access code ready' : 'Create an access code'}
                </h2>
                <p className="helper" style={{ marginTop: '8px' }}>
                  {portalCodePatient.name} can use this code to open their patient portal.
                </p>
              </div>
              <button ref={portalCodeCloseRef} type="button" className="btn btn-secondary" onClick={closePortalCode} disabled={portalCodeLoading} aria-label="Close access code dialog">
                Close
              </button>
            </div>
            <Link href="/patient" target="_blank" rel="noreferrer" className="btn btn-secondary btn-block" style={{ marginTop: '12px' }}>
              Open patient portal page
            </Link>

            {portalCodeLoading && <p role="status" className="helper" style={{ marginTop: '18px' }}>Working…</p>}
            {portalCode && (
              <>
                <label className="label" htmlFor="generated-patient-code" style={{ marginTop: '18px', display: 'block' }}>One-time patient access code</label>
                <div className="modal-code-box" style={{ marginTop: '8px' }}>
                  <input
                    id="generated-patient-code"
                    className="input mono-code modal-code-value"
                    value={portalCode.code}
                    readOnly
                    onFocus={event => event.target.select()}
                  />
                </div>
                <p className="helper" style={{ marginTop: '10px' }}>
                  Expires {new Date(portalCode.expires_at).toLocaleString()}. It is used once to open a patient session.
                </p>
                <div className="notice notice-warning" style={{ marginTop: '12px' }}>
                  Copy or send it now. Closing this window hides the code and it cannot be shown again. Closing does not invalidate it.
                  Generating a replacement revokes this unused code.
                </div>
                <div className="mobile-record-actions" style={{ marginTop: '16px' }}>
                  <button type="button" className="btn btn-primary" onClick={copyPortalCode}>
                    {portalCodeCopied ? 'Copied' : 'Copy code'}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={revokePortalCode} disabled={portalCodeLoading}>
                    Revoke unused code
                  </button>
                </div>
              </>
            )}
            {portalCodeMessage && <p role="status" className="notice notice-success" style={{ marginTop: '12px' }}>{portalCodeMessage}</p>}
            {portalCodeError && <p role="alert" className="notice notice-error" style={{ marginTop: '12px' }}>{portalCodeError}</p>}
            {!portalCode && !portalCodeLoading && (
              <button type="button" className="btn btn-primary" onClick={() => generatePortalCode(portalCodePatient)} style={{ marginTop: '16px' }}>
                {portalCodeMessage ? 'Generate another code' : 'Try again'}
              </button>
            )}
          </section>
        </div>
      )}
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
              <button type="button" className="btn btn-secondary" onClick={refreshWorkspace}>Retry</button>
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
                      refreshWorkspace()
                    }}
                  >
                    <Icon name="refresh" size={14} />
                    Refresh
                  </button>
                </div>
              </div>
              <details className="scan-status-guide">
                <summary>What do the scan statuses mean?</summary>
                <dl>
                  <div><dt><ScanStatus status="queued" /></dt><dd>Waiting for its turn.</dd></div>
                  <div><dt><ScanStatus status="processing" /></dt><dd>Building the 3D scan.</dd></div>
                  <div><dt><ScanStatus status="rendered" /></dt><dd>Ready to open in the viewer.</dd></div>
                  <div><dt><ScanStatus status="failed" /></dt><dd>Processing stopped. Check the reason shown on the scan.</dd></div>
                </dl>
              </details>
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
                <>
                  <div className="table-wrap desktop-table-only">
                    <table className="table">
                      <caption>Processing queue. Track submitted videos from waiting in the queue to 3D review.</caption>
                      <thead>
                        <tr><th scope="col">Patient</th><th scope="col">Video</th><th scope="col">Status</th><th scope="col">Progress</th><th scope="col">Submitted</th><th scope="col">Actions</th></tr>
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
                              <td><ScanStatus status={scan.status} /><ScanFailure scan={scan} /></td>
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
                                    <Link href={`/longitudinal?scan=${encodeURIComponent(scan.id)}`} className="btn btn-secondary">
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
                  <div className="mobile-cards-only" style={{ padding: '12px' }}>
                    {pagedQueue.map(scan => {
                      const patient = patientMap.get(scan.patient_id)
                      return (
                        <article key={scan.id} className="mobile-record-card">
                          <div className="mobile-record-head">
                            <div style={{ minWidth: 0 }}>
                              <strong className="mobile-record-title">{scan.video_filename}</strong>
                              <div className="mobile-record-meta">
                                {patient ? (
                                  <>
                                    {patient.name} · <span className="mono-code">{patient.patient_code}</span>
                                  </>
                                ) : (
                                  <span className="mono-code">{scan.patient_id?.slice(0, 8)}…</span>
                                )}
                              </div>
                            </div>
                            <ScanStatus status={scan.status} />
                          </div>
                          <div className="mobile-record-meta">
                            {scan.created_at ? new Date(scan.created_at).toLocaleString() : '—'}
                          </div>
                          {scan.status === 'processing' && (
                            <div>
                              <div className="mobile-record-meta" style={{ marginBottom: '6px' }}>
                                {scan.current_step_name ? `Step ${scan.current_step}/7 · ${scan.current_step_name}` : 'Starting…'}
                              </div>
                              <div className="progress-bar">
                                <div style={{ width: `${scan.progress_percent || 0}%`, transition: 'width .5s ease' }} />
                              </div>
                            </div>
                          )}
                          <ScanFailure scan={scan} />
                          {scan.status === 'rendered' && (
                            <div className="mobile-record-actions">
                              <Link href={`/longitudinal?scan=${encodeURIComponent(scan.id)}`} className="btn btn-secondary">
                                Review 3D
                              </Link>
                            </div>
                          )}
                        </article>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'patients' && (
            <div className="card">
              <div className="card-header patient-records-header">
                <h2 className="card-title">Patient records</h2>
                <div className="patient-records-controls">
                  <input
                    className="input"
                    value={query}
                    onChange={e => {
                      setQuery(e.target.value)
                      setPatientPage(1)
                    }}
                    placeholder="Search name or code"
                    aria-label="Search patients by name or code"
                  />
                  <button type="button" className="btn btn-secondary" onClick={() => polling.current?.refreshPatients()}>
                    <Icon name="refresh" size={14} /> Refresh records
                  </button>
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
                <>
                  <div className="table-wrap desktop-table-only">
                    <table className="table">
                      <caption>Patient records. Find patient records and manage portal access. The patient code identifies the record.</caption>
                      <thead>
                        <tr><th scope="col">Patient</th><th scope="col">Code</th><th scope="col">Registered</th><th scope="col">Portal access code</th><th scope="col">Status</th><th scope="col">Actions</th></tr>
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
                            <td>
                              {p.last_portal_code ? (
                                <>
                                  <div className="muted" style={{ fontSize: '12px', marginBottom: '5px' }}>
                                    Last generated {new Date(p.last_portal_code.generated_at).toLocaleString()}
                                  </div>
                                  <span className={`status ${p.last_portal_code.used ? 'status-rendered' : 'status-warning'}`}>
                                    {p.last_portal_code.used ? 'Used' : 'Not used'}
                                  </span>
                                </>
                              ) : <span className="muted">No code generated</span>}
                            </td>
                            <td><span className="status status-rendered">Active</span></td>
                            <td>
                              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  onClick={() => {
                                    setSelectedPatient(p)
                                    setQueuePage(1)
                                    setTab('queue')
                                  }}
                                >
                                  View scans
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  onClick={() => generatePortalCode(p)}
                                >
                                  Generate patient access code
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="mobile-cards-only" style={{ padding: '12px' }}>
                    {pagedPatients.map(p => (
                      <article key={p.id} className="mobile-record-card">
                        <div className="mobile-record-head">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                            <span className="record-avatar">{p.name?.slice(0, 2).toUpperCase()}</span>
                            <div style={{ minWidth: 0 }}>
                              <strong className="mobile-record-title">{p.name}</strong>
                              <div className="mono-code" style={{ fontSize: '12px' }}>{p.patient_code}</div>
                            </div>
                          </div>
                          <span className="status status-rendered">Active</span>
                        </div>
                        <div className="mobile-record-meta">
                          Registered: {p.created_at ? new Date(p.created_at).toLocaleDateString() : '—'}
                        </div>
                        <div className="mobile-record-meta">
                          {p.last_portal_code ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span>Access code:</span>
                              <span className={`status ${p.last_portal_code.used ? 'status-rendered' : 'status-warning'}`}>
                                {p.last_portal_code.used ? 'Used' : 'Not used'}
                              </span>
                            </div>
                          ) : (
                            'Portal code: No code generated'
                          )}
                        </div>
                        <div className="mobile-record-actions">
                          <button
                            type="button"
                            className="btn btn-secondary"
                            onClick={() => {
                              setSelectedPatient(p)
                              setQueuePage(1)
                              setTab('queue')
                            }}
                          >
                            View scans
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => generatePortalCode(p)}
                          >
                            Access code
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </>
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
                  className="btn btn-primary mobile-btn-block"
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
