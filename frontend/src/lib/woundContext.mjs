// Resolve URL context only against owner-scoped API results. Never guess a
// different patient/site when a saved link is stale or unauthorized.
export async function loadWoundContext(params, api) {
  const patients = await api.patients()
  const scanId = params.get('scan') || ''
  const scan = scanId ? await api.scan(scanId) : null
  const requestedPatient = params.get('patient') || ''
  if (scan && requestedPatient && scan.patient_id !== requestedPatient) throw new Error('Requested patient is unavailable.')
  const selectedPatientId = scan?.patient_id || requestedPatient || patients[0]?.id || ''
  if (selectedPatientId && !patients.some(p => p.id === selectedPatientId)) throw new Error('Requested patient is unavailable.')
  if (!selectedPatientId) return { patients, selectedPatientId: '', selectedWoundId: '', wounds: [], unassignedScans: [] }
  const result = await api.wounds(selectedPatientId)
  const wounds = result.wounds || []
  const unassignedScans = result.unassigned_scans || []
  const unassignedRequested = params.get('wound') === 'unassigned'
  const requestedWound = unassignedRequested ? '' : params.get('wound') || ''
  if (scan && requestedWound && scan.wound_id !== requestedWound) throw new Error('Requested wound is unavailable.')
  const selectedWoundId = scan ? (scan.wound_id || '') : unassignedRequested ? '' : requestedWound || (unassignedScans.length ? '' : wounds[0]?.id || '')
  if (selectedWoundId && !wounds.some(w => w.id === selectedWoundId)) throw new Error('Requested wound is unavailable.')
  return { patients, selectedPatientId, selectedWoundId, wounds, unassignedScans }
}
