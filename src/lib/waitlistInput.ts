// Waitlist input helpers (2026-12-10 phone test).
//
// Phone: iOS/Android autofill hands over "+1 555 014 2200" — eleven
// digits with the US country code. The old formatter sliced the
// first ten, silently turning that into a number starting "(155)" and
// dropping the last digit. Rule here: a leading US country code is
// removed, a ten-digit US number is formatted, and anything we do
// not recognise (international, an extension, extra digits) is
// left exactly as typed rather than truncated into a wrong number.
// An extension is part of the number, never more digits of it:
// "555-014-2200 x42" must not be stored as a 12-digit number
// nobody can dial. It is split off, the main number is handled
// normally, and the extension rides along as " x42".
// Every way people actually write one: x42, ext 123, ext. 123,
// ext: 123, the full word "extension 123" (colon or not), and the
// bare #123. A word marker may also carry the # ("ext. #123").
// The first two rounds only knew x/ext, so "extension", "ext:" and
// "#123" each fell through and concatenated (third verifier,
// 2026-12-10). Hyphen/colon markers ("ext-123", "x:123"), a
// trailing full stop ("ext 123."), and a dial-pause comma after
// a complete number (",123") are the same extension.
const EXTENSION_MARKER = String.raw`(?:x[.:-]?|ext(?:ension)?[.:-]?\s*#?|#)`
const EXTENSION = new RegExp(`${EXTENSION_MARKER}\\s*(\\d+)\\.?\\s*$`, 'i')
// A dial-pause comma is an extension only after a complete
// (10+ digit) number — "555,014" is punctuation, not x014.
const COMMA_EXTENSION = /,\s*(\d+)\.?\s*$/
const PARTIAL_COMMA_EXTENSION = /,\s*\d*\.?\s*$/
// Partial includes the keystrokes on the way to the marker: typed
// one character at a time, "e", "ex", "exte", "extensio" must all
// survive, or the formatter drops them and the extension digits
// concatenate onto the main number (second verifier, 2026-12-10).
// Same for a finished marker still waiting for its digits: "ext:",
// "extension ", "#". Digits may only follow a finished marker, so
// "e123" is not quietly treated as an extension.
const PARTIAL_EXTENSION = new RegExp(
  `(?:${EXTENSION_MARKER}\\s*\\d*\\.?|e(?:x(?:t(?:e(?:n(?:s(?:i(?:o)?)?)?)?)?)?)?)\\s*$`, 'i')

function commaMatch(value: string, pattern: RegExp) {
  const m = value.match(pattern)
  return m && value.slice(0, m.index).replace(/\D/g, '').length >= 10 ? m : null
}
const extensionMatch = (value: string) => value.match(EXTENSION) ?? commaMatch(value, COMMA_EXTENSION)
const partialExtensionMatch = (value: string) =>
  value.match(PARTIAL_EXTENSION) ?? commaMatch(value, PARTIAL_COMMA_EXTENSION)

export function usPhoneDigits(value: string): string | null {
  const trimmed = value.trim()
  if (partialExtensionMatch(trimmed) && /\d/.test(trimmed)) return null
  let digits = trimmed.replace(/\D/g, '')
  if (trimmed.startsWith('+')) {
    // +1 is the US country code and nothing else, so it comes off
    // at any length — including mid-typing, where "+1 555" is not
    // an area code of 155. Any other + is another country: not
    // ours to reformat, at any length. (Checking only the finished
    // length was the bug: "+44..." typed character by character
    // lost its + on the first keystroke and was then squeezed
    // into US parentheses.)
    if (!trimmed.startsWith('+1')) return null
    digits = digits.slice(1)
  } else if (digits.length === 13 && digits.startsWith('001')) {
    digits = digits.slice(3)
  } else if (digits.startsWith('0')) {
    return null // 001/0044 still being typed, or not US at all
  } else if (digits.length === 11 && digits.startsWith('1')) {
    digits = digits.slice(1)
  }
  return digits.length <= 10 ? digits : null
}

export function formatUsPhone(value: string): string {
  // A lone + or +1 is someone mid-keystroke, not an empty field.
  if (/^\+1?\D*$/.test(value.trim()) && value.trim()) return value
  const digits = usPhoneDigits(value)
  if (digits === null) return value // never mangle what we cannot parse
  if (!digits) return ''
  if (digits.length <= 3) return `(${digits}`
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`
  const formatted = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
  // Keep one space typed after a complete number: it is usually
  // the gap before "ext."/"x", and dropping it glues them on.
  return digits.length === 10 && /\s$/.test(value) ? `${formatted} ` : formatted
}

/** What to store: US country code removed; another country keeps
 *  its + and every digit; an extension stays an extension. */
export function phoneDigitsToStore(value: string): string {
  const ext = extensionMatch(value)
  // A dangling "x"/"ext:"/"#"/"extension" with no digits is not
  // an extension;
  // strip it so the main number still normalises ("+1 ... x"
  // must not store its country code back on).
  const partial = ext ? null : partialExtensionMatch(value)
  const cut = ext ?? partial
  // A separator comma before the marker ("..., extension 123")
  // is not itself a dial-pause extension.
  const main = (cut ? value.slice(0, cut.index) : value).replace(/[,\s]+$/, '')
  const digits = main.replace(/\D/g, '')
  const us = usPhoneDigits(main)
  const stored = us !== null ? us
    : main.trim().startsWith('+') ? `+${digits}`
    : digits.startsWith('00') ? `+${digits.slice(2)}`
    : digits
  return stored && ext ? `${stored} x${ext[1]}` : stored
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
