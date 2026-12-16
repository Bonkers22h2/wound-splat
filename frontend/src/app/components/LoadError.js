'use client'

export function LoadError({ error, stale = false, onRetry }) {
  if (!error) return null
  return <div className="notice notice-error" role="alert" style={{ margin: '12px 0' }}>
    <p>{error}</p>
    {stale && <p>Last loaded data is shown and may be out of date.</p>}
    {onRetry && <button type="button" className="btn btn-secondary" onClick={onRetry} style={{ marginTop: 8 }}>Retry</button>}
  </div>
}

export function ScanFailure({ scan }) {
  if (scan.status !== 'failed') return null
  return <p className="helper" style={{ marginTop: 6, maxWidth: '100%', overflowWrap: 'anywhere' }}>
    {scan.failure_message || 'Processing failed. Ask the operator to review the processing logs before resubmitting.'}
  </p>
}
