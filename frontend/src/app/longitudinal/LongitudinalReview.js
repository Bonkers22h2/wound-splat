'use client'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ReviewContent } from './ReviewContent'
import styles from './longitudinal.module.css'

// All data is owned by useLongitudinal: comparisons and summary cannot poll apart.
export function PatientReview({ patient, preferredScanId = '', woundId, history, onTissueSaved }) {
  const params = useSearchParams()
  if (!history) return <div className="analysis-card empty" role="status">Loading actual scan results…</div>
  return <>
    {(history.pending > 0 || history.failed > 0) && <p className={styles.notice}>{history.pending} scan(s) processing or queued · {history.failed} failed. <Link href="/admin">Open Clinical Workspace</Link></p>}
    <ReviewContent key={`${preferredScanId}-${params.get('baseline')}-${params.get('view')}`} patient={patient} woundId={woundId} scans={history.scans} preferredScanId={preferredScanId} baselineId={params.get('baseline')} initialView={params.get('view')} onTissueSaved={onTissueSaved} />
  </>
}
