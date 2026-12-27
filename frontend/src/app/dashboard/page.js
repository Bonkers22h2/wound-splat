'use client'
import ScanStatus from '../components/ScanStatus'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import Navbar from '../components/Navbar'
import { Icon } from '../components/Icons'
import { standaloneHref } from '@/lib/scanNavigation.mjs'
import { dashboardApi, authApi } from '@/lib/api'
import { CLINIC_NAME } from '@/lib/clinic'
import {
  clearSession,
  getServerSessionSnapshot,
  getSessionSnapshot,
  subscribeAuth,
} from '@/lib/auth'

const ASSESSMENTS_PER_PAGE = 5
const PATIENTS_PER_PAGE = 3

function VerifyEmailBanner({ email }) {
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function send() {
    if (busy) return
    setBusy(true); setMessage('')
    try { await authApi.verifyEmailCode(); setSent(true) }
    catch (err) { setMessage(err.message || 'Could not send a code.') }
    finally { setBusy(false) }
  }
  async function verify(event) {
    event.preventDefault()
    if (!/^\d{8}$/.test(code)) { setMessage('Enter the 8-digit code.'); return }
    if (busy) return
    setBusy(true); setMessage('')
    try { await authApi.verifyEmail(code); setDone(true) }
    catch (err) { setMessage(err.message || 'Could not verify email.') }
    finally { setBusy(false) }
  }
  if (done) return <div className="notice notice-success" role="status">Email verified. Password recovery is now available.</div>
  return <section className="notice notice-warning" aria-label="Verify your email">
    <strong>Verify your email</strong><p>Verify {email} to enable password recovery.</p>
    <button type="button" className="btn btn-secondary" disabled={busy} onClick={send}>{sent ? 'Resend code' : 'Send verification code'}</button>
    {sent && <form onSubmit={verify}><label htmlFor="verify-existing-code">Verification code</label><input id="verify-existing-code" className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={event => setCode(event.target.value)} /><button className="btn btn-primary" disabled={busy} type="submit">Verify email</button></form>}
    {message && <p role="alert">{message}</p>}
  </section>
}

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

export default function DashboardPage() {
  const router = useRouter()
  const session = useSyncExternalStore(
    subscribeAuth,
    getSessionSnapshot,
    getServerSessionSnapshot
  )

  const [summary, setSummary] = useState(() => dashboardApi.cachedSummary() ?? null)
  const [loading, setLoading] = useState(() => !dashboardApi.cachedSummary())
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const lastRefresh = useRef(0)
  const [assessmentPage, setAssessmentPage] = useState(1)
  const [patientPage, setPatientPage] = useState(1)

  useEffect(() => {
    let active = true
    const force = lastRefresh.current !== refreshTick
    lastRefresh.current = refreshTick
    dashboardApi.getSummary(force ? 0 : undefined)
      .then((data) => {
        if (!active) return
        setSummary(data)
        setError('')
      })
      .catch((err) => {
        if (!active) return
        if (err?.status === 401) {
          clearSession()
          router.replace('/login?reason=expired&next=/dashboard')
          return
        }
        if ([403, 404].includes(err?.status)) setSummary(null)
        setError(err?.message || 'Could not load dashboard metrics from the backend.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [router, refreshTick])

  const handleRefresh = () => {
    setLoading(true)
    setAssessmentPage(1)
    setPatientPage(1)
    setRefreshTick(t => t + 1)
  }

  const patients = summary?.patients || []
  const assessments = summary?.assessments || []
  const assessmentPageCount = Math.max(1, Math.ceil(assessments.length / ASSESSMENTS_PER_PAGE))
  const patientPageCount = Math.max(1, Math.ceil(patients.length / PATIENTS_PER_PAGE))
  const currentAssessmentPage = Math.min(assessmentPage, assessmentPageCount)
  const currentPatientPage = Math.min(patientPage, patientPageCount)
  const pagedAssessments = assessments.slice(
    (currentAssessmentPage - 1) * ASSESSMENTS_PER_PAGE,
    currentAssessmentPage * ASSESSMENTS_PER_PAGE
  )
  const pagedPatients = patients.slice(
    (currentPatientPage - 1) * PATIENTS_PER_PAGE,
    currentPatientPage * PATIENTS_PER_PAGE
  )
  const stats = summary?.stats || {
    totalPatients: 0,
    totalAssessments: 0,
    completedAssessments: 0,
    withMeasurements: 0,
    queuedAssessments: 0,
    processingAssessments: 0,
    activeProcessing: 0,
    failedAssessments: 0,
  }

  const latestRendered = assessments.find(item => item.status === 'rendered')
  const totalForBar = Math.max(stats.totalAssessments, 1)
  const pct = (count) => Math.round((count / totalForBar) * 100)
  const completionRate = stats.totalAssessments > 0
    ? Math.round((stats.completedAssessments / stats.totalAssessments) * 100)
    : 0
  const measurementCoverage = stats.completedAssessments > 0
    ? Math.round((stats.withMeasurements / stats.completedAssessments) * 100)
    : 0

  const assessmentCountByPatient = assessments.reduce((acc, scan) => {
    acc[scan.patient_id] = (acc[scan.patient_id] || 0) + 1
    return acc
  }, {})

  return (
    <>
      <Navbar />
      <main className="page">
        <div className="page-container">
          <div className="page-header">
            <div>
              <div className="eyebrow">Clinical dashboard</div>
              <h1 className="page-title">
                {session ? `Welcome, ${session.fullName}` : 'Clinical overview'}
              </h1>
              <p className="page-subtitle">
                {session
                  ? `${CLINIC_NAME} · Patient summary and wound reconstruction activity.`
                  : 'Real-time summary of registered patients, wound scans, and reconstruction status.'}
              </p>
            </div>
            <div className="dashboard-header-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleRefresh}
                disabled={loading}
              >
                <Icon name="refresh" size={15} />
                {loading ? 'Refreshing…' : 'Refresh'}
              </button>
            </div>
          </div>

          {session?.emailVerified === false && <VerifyEmailBanner email={session.email} />}

          {error && (
            <div className="dashboard-banner notice notice-error" role="alert" style={{ marginBottom: '20px' }}>
              <div>
                <strong>Could not load dashboard data</strong>
                <span> · {error}</span>
              </div>
              <button type="button" className="btn btn-secondary" onClick={handleRefresh}>
                Retry
              </button>
            </div>
          )}

          <section aria-label="Key clinical metrics" className="grid-4" style={{ marginBottom: '22px' }}>
            <div className="metric-card">
              <div className="metric-head">
                <span>Registered patients</span>
                <span className="metric-icon"><Icon name="patient" size={16} /></span>
              </div>
              <div className="metric-value">{loading && !summary ? '—' : stats.totalPatients}</div>
              <div className="metric-meta">Active clinic records</div>
            </div>

            <div className="metric-card">
              <div className="metric-head">
                <span>Total assessments</span>
                <span className="metric-icon"><Icon name="file" size={16} /></span>
              </div>
              <div className="metric-value">{loading && !summary ? '—' : stats.totalAssessments}</div>
              <div className="metric-meta">
                {loading && !summary ? 'Loading…' : `${stats.withMeasurements} with measurements`}
              </div>
            </div>

            <div className="metric-card">
              <div className="metric-head">
                <span>Active queue</span>
                <span className="metric-icon metric-icon-blue"><Icon name="clock" size={16} /></span>
              </div>
              <div className="metric-value" style={{ color: 'var(--blue)' }}>
                {loading && !summary ? '—' : stats.activeProcessing}
              </div>
              <div className="metric-meta">
                {loading && !summary
                  ? 'Checking pipeline…'
                  : `${stats.processingAssessments} processing · ${stats.queuedAssessments} queued`}
              </div>
            </div>

            <div className="metric-card">
              <div className="metric-head">
                <span>Ready for review</span>
                <span className="metric-icon"><Icon name="check" size={16} /></span>
              </div>
              <div className="metric-value" style={{ color: 'var(--teal)' }}>
                {loading && !summary ? '—' : stats.completedAssessments}
              </div>
              <div className="metric-meta">
                {loading && !summary
                  ? 'Calculating…'
                  : `${completionRate}% completion rate`}
              </div>
            </div>
          </section>

          <div className="dashboard-main-grid">
            <section className="card" aria-label="Recent wound assessments">
              <div className="card-header">
                <div>
                  <h2 className="card-title">Recent assessments</h2>
                  <span className="card-subtitle">Latest wound video submissions and processing status</span>
                </div>
                {assessments.length > 0 && (
                  <PaginationControls
                    label="Recent assessments"
                    page={currentAssessmentPage}
                    pageCount={assessmentPageCount}
                    onPageChange={setAssessmentPage}
                  />
                )}
                {/* <Link href="/admin" className="dashboard-card-link">View full queue</Link> */}
              </div>
              {assessments.length === 0 ? (
                <div className="empty">
                  <div className="empty-icon"><Icon name="activity" size={20} /></div>
                  <strong>{loading ? 'Loading assessments…' : 'No assessments yet'}</strong>
                  <span className="helper">Submitted wound videos will appear here with status and 3D review links.</span>
                </div>
              ) : (
                <>
                  <div className="table-wrap desktop-table-only">
                    <table className="table">
                      <caption>Recent assessments. Review recent submissions. Open a completed assessment to see its 3D scan.</caption>
                      <thead>
                        <tr>
                          <th scope="col">Assessment</th>
                          <th scope="col">Patient</th>
                          <th scope="col">Status</th>
                          <th scope="col">Review</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedAssessments.map(scan => (
                          <tr key={scan.id}>
                            <td>
                              <strong style={{ display: 'block' }}>{scan.video_filename}</strong>
                              <span className="muted" style={{ fontSize: '12px' }}>
                                {scan.created_at ? new Date(scan.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                              </span>
                            </td>
                            <td>
                              <span style={{ display: 'block', fontWeight: 600 }}>{scan.patient_name || 'Patient'}</span>
                              <span className="mono-code" style={{ fontSize: '12px' }}>{scan.patient_code || '—'}</span>
                            </td>
                            <td>
                              <ScanStatus status={scan.status} />
                              {scan.status === 'processing' && (
                                <div className="progress-bar" style={{ marginTop: '6px', minWidth: '96px' }}>
                                  <div style={{ width: `${scan.progress_percent || 0}%` }} />
                                </div>
                              )}
                            </td>
                            <td>
                              {scan.status === 'rendered' ? (
                                <div className="assessment-actions">
                                  <Link href={standaloneHref('viewer', scan.id, '/dashboard')} className="dashboard-card-link">3D View</Link>
                                  <Link href={standaloneHref('tissue', scan.id, '/dashboard')} className="dashboard-card-link">Tissue</Link>
                                </div>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="mobile-cards-only" style={{ padding: '12px' }}>
                    {pagedAssessments.map(scan => (
                      <article key={scan.id} className="mobile-record-card">
                        <div className="mobile-record-head">
                          <div>
                            <strong className="mobile-record-title">{scan.video_filename}</strong>
                            <div className="mobile-record-meta">
                              {scan.patient_name || 'Patient'} · <span className="mono-code">{scan.patient_code || '—'}</span>
                            </div>
                          </div>
                          <ScanStatus status={scan.status} />
                        </div>
                        <div className="mobile-record-meta">
                          {scan.created_at ? new Date(scan.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}
                        </div>
                        {scan.status === 'processing' && (
                          <div className="progress-bar">
                            <div style={{ width: `${scan.progress_percent || 0}%` }} />
                          </div>
                        )}
                        {scan.status === 'rendered' && (
                          <div className="mobile-record-actions">
                            <Link href={standaloneHref('viewer', scan.id, '/dashboard')} className="btn btn-primary">3D View</Link>
                            <Link href={standaloneHref('tissue', scan.id, '/dashboard')} className="btn btn-secondary">Tissue</Link>
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                </>
              )}
            </section>

            <div className="dashboard-secondary-grid">
              <section className="card" aria-label="Registered patients">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">Patient summary</h2>
                    <span className="card-subtitle">Recently active patient records</span>
                  </div>
                  {patients.length > 0 && (
                    <PaginationControls
                      label="Patient summary"
                      page={currentPatientPage}
                      pageCount={patientPageCount}
                      onPageChange={setPatientPage}
                    />
                  )}
                  {/* <Link href="/admin" className="dashboard-card-link">Manage patients</Link> */}
                </div>
                {patients.length === 0 ? (
                  <div className="empty">
                    <div className="empty-icon"><Icon name="patient" size={20} /></div>
                    <strong>{loading ? 'Loading patients…' : 'No patients registered'}</strong>
                    <span className="helper">Register a patient in the Clinical Workspace to begin tracking scans.</span>
                  </div>
                ) : (
                  <>
                    <div className="table-wrap desktop-table-only">
                      <table className="table">
                        <caption>Patient summary. Assessment counts show how many submitted scans belong to each patient.</caption>
                        <thead>
                          <tr>
                            <th scope="col">Patient</th>
                            <th scope="col">Code</th>
                            <th scope="col">Assessments</th>
                            <th scope="col">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pagedPatients.map(patient => (
                            <tr key={patient.id}>
                              <td>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                  <span className="record-avatar">
                                    {patient.name?.slice(0, 2).toUpperCase() || 'PT'}
                                  </span>
                                  <strong>{patient.name}</strong>
                                </div>
                              </td>
                              <td className="mono-code">{patient.patient_code}</td>
                              <td className="tabular">{assessmentCountByPatient[patient.id] || 0}</td>
                              <td><span className="status status-rendered">Active</span></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="mobile-cards-only" style={{ padding: '12px' }}>
                      {pagedPatients.map(patient => (
                        <article key={patient.id} className="mobile-record-card">
                          <div className="mobile-record-head">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                              <span className="record-avatar">
                                {patient.name?.slice(0, 2).toUpperCase() || 'PT'}
                              </span>
                              <div style={{ minWidth: 0 }}>
                                <strong className="mobile-record-title">{patient.name}</strong>
                                <div className="mono-code" style={{ fontSize: '12px' }}>{patient.patient_code}</div>
                              </div>
                            </div>
                            <span className="status status-rendered">Active</span>
                          </div>
                          <div className="mobile-record-meta">
                            Assessments: <strong className="tabular">{assessmentCountByPatient[patient.id] || 0}</strong>
                          </div>
                        </article>
                      ))}
                    </div>
                  </>
                )}
              </section>

              <aside className="dashboard-side-col" aria-label="Pipeline health and shortcuts">
                <section className="card">
                  <div className="card-header">
                    <h2 className="card-title">Pipeline breakdown</h2>
                    <span className="muted" style={{ fontSize: '12px' }}>{stats.totalAssessments} total</span>
                  </div>
                  <div className="card-body">
                    <div className="pipeline-bar" aria-label="Assessment status distribution">
                      {stats.completedAssessments > 0 && (
                        <span
                          className="pipeline-seg seg-rendered"
                          style={{ width: `${pct(stats.completedAssessments)}%` }}
                          title={`Completed: ${stats.completedAssessments}`}
                        />
                      )}
                      {stats.processingAssessments > 0 && (
                        <span
                          className="pipeline-seg seg-processing"
                          style={{ width: `${pct(stats.processingAssessments)}%` }}
                          title={`Processing: ${stats.processingAssessments}`}
                        />
                      )}
                      {stats.queuedAssessments > 0 && (
                        <span
                          className="pipeline-seg seg-queued"
                          style={{ width: `${pct(stats.queuedAssessments)}%` }}
                          title={`Queued: ${stats.queuedAssessments}`}
                        />
                      )}
                      {stats.failedAssessments > 0 && (
                        <span
                          className="pipeline-seg seg-failed"
                          style={{ width: `${pct(stats.failedAssessments)}%` }}
                          title={`Failed: ${stats.failedAssessments}`}
                        />
                      )}
                    </div>

                    <div className="pipeline-legend">
                      <div className="pipeline-row">
                        <span><i className="legend-dot seg-rendered" />Completed</span>
                        <strong className="tabular">{stats.completedAssessments}</strong>
                      </div>
                      <div className="pipeline-row">
                        <span><i className="legend-dot seg-processing" />Processing</span>
                        <strong className="tabular">{stats.processingAssessments}</strong>
                      </div>
                      <div className="pipeline-row">
                        <span><i className="legend-dot seg-queued" />Queued</span>
                        <strong className="tabular">{stats.queuedAssessments}</strong>
                      </div>
                      <div className="pipeline-row">
                        <span><i className="legend-dot seg-failed" />Failed</span>
                        <strong className="tabular">{stats.failedAssessments}</strong>
                      </div>
                    </div>

                    <div className="coverage-box">
                      <div className="coverage-head">
                        <span>Measurement coverage</span>
                        <strong className="tabular">{measurementCoverage}%</strong>
                      </div>
                      <div className="progress-bar">
                        <div style={{ width: `${measurementCoverage}%`, background: 'var(--teal)' }} />
                      </div>
                      <p className="helper" style={{ marginTop: '6px' }}>
                        {stats.withMeasurements} of {stats.completedAssessments} rendered scans include geometry measurements.
                      </p>
                    </div>
                  </div>
                </section>

              </aside>
            </div>
          </div>
        </div>
      </main>
    </>
  )
}
