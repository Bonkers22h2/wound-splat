// Drafts and mutation messages belong to the patient/wound where they began.
export function readScopedForm(state, context, empty) {
  return state?.context === context ? state.value : empty
}

export function completeScopedForm(state, context, patch) {
  return state?.context === context
    ? { context, value: { ...state.value, ...patch } }
    : state
}
