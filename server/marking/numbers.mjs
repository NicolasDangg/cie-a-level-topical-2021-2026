// Reading a numerical answer the way a student types it: "-1.3 × 10⁶",
// "−1.3x10^6", "-1.3e6", "1 300 000", "1,300,000". Anything else is null:
// code compares numbers, it never guesses at words.

const SUPERSCRIPT = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' }

export function parseNumber(input) {
  if (typeof input !== 'string') return null
  let s = input.trim()
  if (!s || s.length > 60) return null
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, (m) => `^${[...m].map((c) => SUPERSCRIPT[c]).join('')}`)
  s = s.replace(/[−–—]/g, '-').replace(/\s*[×x*·]\s*10\s*\^?\s*/gi, 'e').replace(/\s+/g, ' ')
  // Thousands separators: "1,300,000" or "1 300 000" (groups of three only).
  if (/^[+-]?\d{1,3}([, ]\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/[, ]/g, '')
  s = s.replace(/e\^?\(?([+-]?\d+)\)?$/i, 'e$1')
  if (!/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return null
  const value = Number(s)
  return Number.isFinite(value) ? value : null
}

/** 'yes' | 'no' | 'unsure' for a numeric mark point. */
export function checkNumeric(spec, answer) {
  const raw = spec.field === 'final' ? answer?.final : answer?.text
  if (!raw || !raw.trim()) {
    // A value written only in the working is for a person (or Luna) to find.
    return spec.field === 'final' && answer?.text?.trim() ? 'unsure' : 'no'
  }
  const value = parseNumber(raw)
  if (value === null) return 'unsure'
  const got = spec.signMatters ? value : Math.abs(value)
  const want = spec.signMatters ? spec.value : Math.abs(spec.value)
  const allowed = Math.max(spec.tolerance.abs ?? 0, Math.abs(want) * (spec.tolerance.rel ?? 0))
  return Math.abs(got - want) <= allowed * (1 + 1e-9) ? 'yes' : 'no'
}
