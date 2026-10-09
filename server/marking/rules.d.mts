// Types for rules.mjs, which the owner app also uses to recompute corrected marks.
export type RulePoint = { id: string; marks: number; requires: string[]; impliedBy: string[] }
export type RulePart = { maxMarks: number; points: RulePoint[]; groups: { id: string; max: number; pointIds: string[] }[] }
export type Judgment = 'yes' | 'no' | 'unsure'
export function applyRules(
  part: RulePart,
  raw: Record<string, Judgment>,
): {
  status: 'marked' | 'needs_review'
  score: number | null
  confirmedScore: number
  maxPossible: number
  points: { id: string; awarded: number | null; decision: 'counted' | 'missed' | 'capped' | 'blocked' | 'uncertain'; implied: boolean; cappedBy: string | null }[]
}
