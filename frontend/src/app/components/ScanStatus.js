const LABELS = {
  queued: 'Queued',
  processing: 'Processing',
  rendered: 'Completed',
  failed: 'Failed',
}

export default function ScanStatus({ status }) {
  const label = Object.hasOwn(LABELS, status) ? LABELS[status] : 'Unknown'
  return <span className={`status status-${status}`}>{label}</span>
}
