// Turning per-point judgments into marks: code, not a model, owns this.
//
// Each mark point arrives as 'yes' | 'no' | 'unsure' (from Jev, Luna, a
// numeric check or an empty answer). Then, in this order:
//   impliedBy  a point is credited when any point implying it is credited
//              (a compensatory C mark implied by a correct final answer);
//   requires   a point is blocked unless every point it requires is credited
//              (an A mark that needs its M mark);
//   groups     "max N from this list": credit beyond N is capped;
//   part max   credit beyond the part's maximum is capped.
// Alternatives are inside one point, so they can only ever earn it once.
// Unsure judgments are evaluated both ways: if the score is the same either
// way the part is marked; otherwise it needs review, with the marks that are
// certain reported separately and no score.

const or3 = (values) => (values.includes('yes') ? 'yes' : values.every((v) => v === 'no') ? 'no' : 'unsure')
const and3 = (values) => (values.includes('no') ? 'no' : values.every((v) => v === 'yes') ? 'yes' : 'unsure')

/** Resolved state per point: { state: 'yes'|'no'|'unsure'|'blocked', implied } */
function resolve(points, raw) {
  const byId = new Map(points.map((p) => [p.id, p]))
  const memo = new Map()
  const credit = (id) => {
    if (memo.has(id)) return memo.get(id)
    const p = byId.get(id)
    const implied = or3((p.impliedBy ?? []).map((i) => (credit(i).state === 'yes' ? 'yes' : credit(i).state === 'unsure' ? 'unsure' : 'no')))
    const own = (p.impliedBy ?? []).length ? or3([raw[id], implied]) : raw[id]
    const required = (p.requires ?? []).length ? and3(p.requires.map((r) => (credit(r).state === 'yes' ? 'yes' : credit(r).state === 'unsure' ? 'unsure' : 'no'))) : 'yes'
    let state = own
    if (own !== 'no' && required === 'no') state = 'blocked'
    else if (own === 'yes' && required === 'unsure') state = 'unsure'
    const out = { state, implied: raw[id] !== 'yes' && implied === 'yes' && state === 'yes' }
    memo.set(id, out)
    return out
  }
  return new Map(points.map((p) => [p.id, credit(p.id)]))
}

/** Awards with caps applied, for points whose state is final yes/no/blocked. */
function award(part, resolved) {
  const groupOf = new Map()
  for (const g of part.groups ?? []) for (const id of g.pointIds) groupOf.set(id, g)
  const groupTotals = new Map()
  let total = 0
  const out = new Map()
  for (const p of part.points) {
    const r = resolved.get(p.id)
    if (r.state !== 'yes') {
      out.set(p.id, { awarded: r.state === 'unsure' ? null : 0, decision: r.state === 'unsure' ? 'uncertain' : r.state === 'blocked' ? 'blocked' : 'missed', cappedBy: null })
      continue
    }
    const g = groupOf.get(p.id)
    const groupRoom = g ? g.max - (groupTotals.get(g.id) ?? 0) : Infinity
    const room = Math.min(groupRoom, part.maxMarks - total)
    if (room < p.marks) {
      // Mark-scheme points are all-or-nothing: no partial credit from a cap.
      out.set(p.id, { awarded: 0, decision: 'capped', cappedBy: groupRoom < p.marks ? g.id : 'part' })
      continue
    }
    out.set(p.id, { awarded: p.marks, decision: 'counted', cappedBy: null })
    total += p.marks
    if (g) groupTotals.set(g.id, (groupTotals.get(g.id) ?? 0) + p.marks)
  }
  return { out, total }
}

/**
 * @param part     rubric part (mode 'points')
 * @param raw      { [pointId]: 'yes' | 'no' | 'unsure' }
 * @returns { status, score, confirmedScore, points: [{ id, awarded, decision, implied, cappedBy }] }
 */
export function applyRules(part, raw) {
  for (const p of part.points) if (!['yes', 'no', 'unsure'].includes(raw[p.id])) throw new Error(`no judgment for ${p.id}`)
  const resolved = resolve(part.points, raw)
  const { out } = award(part, resolved)

  const unsure = part.points.filter((p) => raw[p.id] === 'unsure').map((p) => p.id)
  const scoreWith = (value) => {
    const filled = { ...raw }
    for (const id of unsure) filled[id] = value
    return award(part, resolve(part.points, filled)).total
  }
  const low = scoreWith('no')
  const high = unsure.length ? scoreWith('yes') : low
  // With mixed outcomes the score can't exceed `high` or fall below `low`;
  // equal bounds mean every unsure judgment is irrelevant to the mark.
  const settled = low === high

  const points = part.points.map((p) => {
    const o = out.get(p.id)
    // A point whose uncertainty can't change the part's score is still shown as uncertain.
    return { id: p.id, awarded: o.awarded, decision: o.decision, implied: resolved.get(p.id).implied, cappedBy: o.cappedBy }
  })
  const counted = points.reduce((s, p) => s + (p.decision === 'counted' ? p.awarded : 0), 0)
  if (counted !== low) throw new Error('rules: counted marks disagree with the certain score')
  return { status: settled ? 'marked' : 'needs_review', score: settled ? low : null, confirmedScore: low, maxPossible: high, points }
}
