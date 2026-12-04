export async function patientHrefForCode(code, api) {
  const patients = await api.list()
  const found = patients.find(patient => patient.patient_code === code.trim())
  if (!found) throw new Error('Patient code not found. Please contact your clinic.')
  return `/patient?${new URLSearchParams({ patient: found.id, tab: 'overview' })}`
}

export async function loadPortalPatient(id, patientApi, scanApi) {
  const patients = await patientApi.list()
  const patient = patients.find(item => item.id === id)
  if (!patient) throw new Error('This patient is unavailable or belongs to another doctor.')
  return { patient, scans: await scanApi.listForPatient(patient.id) }
}
