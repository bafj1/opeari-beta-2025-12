// Waitlist input helpers (2026-12-10 phone test).
//
// Phone: iOS/Android autofill hands over "+1 555 014 2200" — eleven
// digits with the US country code. The old formatter sliced the
// first ten, silently turning that into a number starting "(155)" and
// dropping the last digit. Rule here: a leading US country code is
// removed, a ten-digit US number is formatted, and anything we do
// not recognise (international, an extension, extra digits) is
// left exactly as typed rather than truncated into a wrong number.
export function usPhoneDigits(value: string): string | null {
  if (/(?:x|ext\.?)\s*\d+\s*$/i.test(value.trim())) return null
  let digits = value.replace(/\D/g, '')
  if (digits.length === 13 && digits.startsWith('001')) digits = digits.slice(3)
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1)
  return digits.length <= 10 ? digits : null
}

export function formatUsPhone(value: string): string {
  const digits = usPhoneDigits(value)
  if (digits === null) return value // never mangle what we cannot parse
  if (!digits) return ''
  if (digits.length <= 3) return `(${digits}`
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
}

/** Digits to store: US country code removed, anything else untouched digits. */
export function phoneDigitsToStore(value: string): string {
  return usPhoneDigits(value) ?? value.replace(/\D/g, '')
}

// Email typo suggestion: only well-known providers with a clearly
// mistyped domain. This never blocks a signup and never rewrites
// anything by itself — the person taps the suggestion, or keeps
// what they typed. Unfamiliar domains are always left alone, so a
// real address at a small provider is never "corrected".
const DOMAIN_TYPOS: Record<string, string> = {
  'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cm': 'gmail.com',
  'gmail.om': 'gmail.com', 'gmail.coom': 'gmail.com', 'gmial.com': 'gmail.com',
  'gamil.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmail.comm': 'gmail.com',
  'googlemail.co': 'googlemail.com',
  'yahoo.co': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'yaho.com': 'yahoo.com',
  'hotmail.co': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'hotmial.com': 'hotmail.com',
  'outlook.co': 'outlook.com', 'outlook.con': 'outlook.com', 'outlok.com': 'outlook.com',
  'icloud.co': 'icloud.com', 'icloud.con': 'icloud.com',
  'aol.co': 'aol.com', 'aol.con': 'aol.com',
  'me.co': 'me.com', 'live.co': 'live.com', 'msn.co': 'msn.com',
}

export function emailSuggestion(value: string): string | null {
  const email = value.trim()
  const at = email.lastIndexOf('@')
  if (at < 1) return null
  const fixed = DOMAIN_TYPOS[email.slice(at + 1).toLowerCase()]
  return fixed ? `${email.slice(0, at)}@${fixed}` : null
}
