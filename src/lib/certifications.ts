// Certifications — one canonical treatment of the stated list on
// caregiver_profiles.certifications, shared by the member profile
// (display), Settings (proof upload) and the data layer's key
// matching (get_caregiver_profile_facts computes the same key in
// SQL). The column was written over the years as plain strings
// ('cpr', 'CPR / First Aid') and as { name } objects; both shapes
// normalize here.
//
// Proof rule (Breada, 2026-12-03): a certification is DISPLAYED on
// a profile only when a proof document is on file for it, rendered
// as "<Label> — proof on file". Stated-but-undocumented
// certifications are not displayed anywhere.

export const CERT_DISPLAY_LABELS: Record<string, string> = {
  cpr: 'CPR Certified',
  first_aid: 'First Aid',
  ece: 'Early Childhood Ed',
  driver: 'Safe Driver',
  background_check: 'Background Check',
  infant_care: 'Infant Care',
  newborn_care: 'Newborn Care',
  special_needs: 'Special Needs Training',
  lifeguard: 'Water Safety / Lifeguard',
  water_safety: 'Water Safety / Lifeguard',
  // Caretaker services step 3 (2026-12-05): the doula and
  // nursing credentials. The profile label is the CREDENTIAL,
  // never a job title — a "night nurse" is displayed as what she
  // is certified or licensed as (design note §5).
  birth_doula_certification: 'Certified Birth Doula',
  postpartum_doula_certification: 'Certified Postpartum Doula',
  newborn_care_specialist: 'Certified Newborn Care Specialist',
  registered_nurse: 'RN',
  licensed_vocational_nurse: 'LVN',
}

// Display labels that are licenses rather than certifications:
// their proof line reads "license on file" instead of "proof on
// file" (Breada's wording, 2026-12-05 — "RN — license on file").
const LICENSE_DISPLAY_LABELS = new Set(['RN', 'LVN'])

// The words after the em dash on a displayed certification line:
// "<Label> — proof on file", or "— license on file" for licenses.
export function certificationProofWording(label: string): string {
  return LICENSE_DISPLAY_LABELS.has(label) ? 'license on file' : 'proof on file'
}

// The stated value's raw name: the string itself, or the { name }
// object's name. Null when the entry carries no usable name.
export function certificationNameOf(raw: any): string | null {
  const name = typeof raw === 'string' ? raw : (raw && typeof raw === 'object' ? raw.name : null)
  if (!name || typeof name !== 'string') return null
  const trimmed = name.trim()
  return trimmed ? trimmed : null
}

// The key a proof document is filed under: the name lowercased
// with every run of non-alphanumerics folded to one underscore and
// edge underscores trimmed — byte-for-byte the key the SQL door
// (get_caregiver_profile_facts) computes, so a document filed in
// Settings matches the stated certification it backs.
export function certificationKeyOf(raw: any): string | null {
  const name = certificationNameOf(raw)
  if (!name) return null
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  return key ? key : null
}

// Display label for one stated certification.
export function certificationLabelOf(raw: any): string | null {
  const name = certificationNameOf(raw)
  if (!name) return null
  const key = name.toLowerCase().replace(/[\s/]+/g, '_')
  return CERT_DISPLAY_LABELS[key]
    || (name.includes(' ') || name.includes('/') ? name : name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()))
}

// All stated certifications as display labels, deduped, in stated
// order. (This is the normalizer MemberProfile has always run; it
// lives here now so every surface agrees.)
export function normalizeCertificationLabels(raw: any): string[] {
  if (!raw) return []
  const values: any[] = Array.isArray(raw) ? raw : [raw]
  const labels: string[] = []
  for (const v of values) {
    const label = certificationLabelOf(v)
    if (label && !labels.includes(label)) labels.push(label)
  }
  return labels
}

// The certifications that may be DISPLAYED: stated entries whose
// key has a proof document on file, as display labels.
export function documentedCertificationLabels(raw: any, proofKeys: string[] | null | undefined): string[] {
  if (!raw || !proofKeys || proofKeys.length === 0) return []
  const proven = new Set(proofKeys)
  const values: any[] = Array.isArray(raw) ? raw : [raw]
  const labels: string[] = []
  for (const v of values) {
    const key = certificationKeyOf(v)
    if (!key || !proven.has(key)) continue
    const label = certificationLabelOf(v)
    if (label && !labels.includes(label)) labels.push(label)
  }
  return labels
}
