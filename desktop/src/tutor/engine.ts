// The tutor engine (SPEC.md 6): levels, promotion and demotion, the review queue,
// drill choice and interleaving. Pure TypeScript, no I/O; the model never sets
// levels. It returns a grade; applyGrade() turns it into the next state.
// Rules from backend/prompts/socratic_tutor.md ("Leveling rules", "Teaching loop",
// "Drill types", "Spaced review"). Test vectors: engine.vectors.json.

export type Mode = 'course' | 'exam' | 'interview' | 'lab' | 'cram'

export type Verdict = 'correct' | 'partial' | 'wrong'

/** Hint ladder rungs the user climbed (app-tracked): 0 none, 1 nudge, 2 pointer, 3 partial, 4 reveal. */
export type HintRung = 0 | 1 | 2 | 3 | 4

/** Review intervals in days (SPEC.md 6). */
export const INTERVALS = [1, 3, 7, 14] as const

export interface ReviewItem {
  /** 0-3 → 1, 3, 7, 14 days. */
  intervalIndex: number
  /** Local date, YYYY-MM-DD. */
  due: string
}

export interface SkillState {
  level: number
  /** Correct answers in a row at the next level, with at most a nudge. */
  streak: number
  /** Whether the current streak includes a passed adversarial question (needed for 5). */
  adversarialInStreak: boolean
  /** Failures per question kind since that kind was last answered correctly. */
  failsByKind: Record<string, number>
  /** Set once the skill reaches level 3. */
  review: ReviewItem | null
}

export interface QuestionInfo {
  kind: string
  targetLevel: number
  adversarial: boolean
  /** An interleaved or due-review question on an earlier skill. */
  isReview: boolean
}

export interface GradeInfo {
  /** 'revealed' = the user took the reveal rung: no credit, no fail. */
  verdict: Verdict | 'revealed'
  misconception?: string | null
}

export type Change = 'promoted' | 'demoted' | 'none'

export interface ApplyResult {
  state: SkillState
  change: Change
  /** Misconception to log (on a demotion or a wrong answer that names one). */
  misconception: string | null
}

export const MAX_LEVEL = 5
/** Most hint help a correct answer may have used and still count toward promotion. */
export const NUDGE: HintRung = 1

export function emptySkill(): SkillState {
  return { level: 0, streak: 0, adversarialInStreak: false, failsByKind: {}, review: null }
}

/** Target level to move on: 3 by default, 4 in exam, interview and cram modes. */
export function targetFor(mode: Mode): number {
  return mode === 'exam' || mode === 'interview' || mode === 'cram' ? 4 : 3
}

/** Days before the exam when cram mode is suggested (skill: "Cram mode": "within a few days"). */
export const CRAM_DAYS = 3

/** Suggest cram mode when the exam is 0 to CRAM_DAYS days away and the course isn't in it yet. */
export function suggestCram(mode: Mode, daysLeft: number | null): boolean {
  return mode !== 'cram' && daysLeft !== null && daysLeft >= 0 && daysLeft <= CRAM_DAYS
}

/** Overall = mean level ÷ 5, as a whole percentage. */
export function overall(levels: number[]): number {
  if (!levels.length) return 0
  return Math.round((levels.reduce((a, b) => a + b, 0) / levels.length / MAX_LEVEL) * 100)
}

// ---------- dates (local calendar dates, never toISOString) ----------

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  const t = new Date(y, m - 1, d + days)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`
}

export const isDue = (r: ReviewItem | null, today: string) => !!r && r.due <= today

// ---------- grading ----------

/**
 * Apply one graded answer to a skill.
 * - Promote one level after two correct answers in a row at the next level
 *   (question target = level + 1), each with at most a nudge-level hint.
 *   Level 5 also needs a passed adversarial question in that streak.
 * - Demote one level when the same kind of question is failed twice; log the
 *   misconception.
 * - Review: a skill enters the queue when it reaches level 3 (due tomorrow). A
 *   correct review answer moves it to the next interval; a miss sends it back to
 *   the first.
 */
export function applyGrade(state: SkillState, q: QuestionInfo, g: GradeInfo, hint: HintRung, today: string): ApplyResult {
  const s: SkillState = { ...state, failsByKind: { ...state.failsByKind }, review: state.review ? { ...state.review } : null }
  let change: Change = 'none'
  let misconception: string | null = null
  const kind = q.kind

  if (g.verdict === 'correct') {
    s.failsByKind[kind] = 0
    const atNext = q.targetLevel === s.level + 1 && s.level < MAX_LEVEL
    if (atNext && hint <= NUDGE) {
      s.streak += 1
      if (q.adversarial) s.adversarialInStreak = true
      const needsAdversarial = s.level + 1 === MAX_LEVEL
      if (s.streak >= 2 && (!needsAdversarial || s.adversarialInStreak)) {
        s.level += 1
        s.streak = 0
        s.adversarialInStreak = false
        change = 'promoted'
      }
    } else if (atNext) {
      // Correct, but with more than a nudge: doesn't count, and breaks the run.
      s.streak = 0
      s.adversarialInStreak = false
    }
    // Correct answers below the next level (review, interleaving) leave the streak alone.
    if (q.isReview && s.review) {
      const next = Math.min(s.review.intervalIndex + 1, INTERVALS.length - 1)
      s.review = { intervalIndex: next, due: addDays(today, INTERVALS[next]) }
    }
  } else {
    s.streak = 0
    s.adversarialInStreak = false
    if (g.verdict === 'wrong') {
      s.failsByKind[kind] = (s.failsByKind[kind] ?? 0) + 1
      if (g.misconception) misconception = g.misconception
      if (s.failsByKind[kind] >= 2) {
        if (s.level > 0) {
          s.level -= 1
          change = 'demoted'
        }
        s.failsByKind[kind] = 0
        misconception = g.misconception || `Missed two "${kind}" questions in a row`
      }
    }
    if (q.isReview && s.review && g.verdict !== 'partial') s.review = { intervalIndex: 0, due: addDays(today, INTERVALS[0]) }
  }

  // Entering (or leaving) the review queue at level 3.
  if (s.level >= 3 && !s.review) s.review = { intervalIndex: 0, due: addDays(today, INTERVALS[0]) }
  return { state: s, change, misconception }
}

// ---------- drills ----------

/** Drill kinds per target level (skill: "Drill types"); 1 is added for level 0. */
export const DRILLS: Record<number, string[]> = {
  1: ['define', 'restate'],
  2: ['predict-output', 'trace', 'state-table', 'diagram-next-step'],
  3: ['fill-missing-line', 'parsons', 'fix-bug', 'extend'],
  4: ['write-from-spec', 'big-o', 'edge-cases', 'tests-first'],
  5: ['subtle-bug', 'breaking-input', 'compare-designs', 'loop-invariant'],
}

/** Kinds each mode favours (skill: "Mode adjustments"), tried first. */
const MODE_FAVOURS: Partial<Record<Mode, string[]>> = {
  exam: ['define', 'trace', 'state-table', 'loop-invariant', 'big-o'],
  interview: ['write-from-spec', 'big-o', 'edge-cases', 'compare-designs'],
  lab: ['fix-bug', 'subtle-bug', 'breaking-input', 'tests-first'],
  // Cram: the standard past-paper question types.
  cram: ['define', 'trace', 'state-table', 'fix-bug', 'big-o', 'edge-cases'],
}

// ---------- visual check questions (F-35) ----------

/** Visual drills on a figure from the course pages, and the levels each fits. */
export const VISUAL_DRILLS: Record<string, { levels: number[]; figures: string[] }> = {
  'label-it': { levels: [1, 2], figures: ['diagram', 'photo', 'other', 'formula', 'code'] },
  'read-the-chart': { levels: [1, 2, 3], figures: ['chart', 'table'] },
  'predict-then-reveal': { levels: [2, 3, 4], figures: ['diagram', 'code', 'formula', 'table', 'other'] },
  'spot-the-problem': { levels: [3, 4, 5], figures: ['diagram', 'chart', 'table', 'code', 'formula', 'other', 'photo'] },
}

/** Every third question is a visual one when a figure is at hand. */
export const isVisualTurn = (asked: number) => asked % 3 === 2

/** A visual drill for this figure kind at this level, rotating; null if none fits. */
export function chooseVisualKind(targetLevel: number, figureKind: string, asked: number): string | null {
  const fits = Object.entries(VISUAL_DRILLS)
    .filter(([, d]) => d.levels.includes(targetLevel) && d.figures.includes(figureKind))
    .map(([k]) => k)
  return fits.length ? fits[asked % fits.length] : null
}

/** Level-5 drills are adversarial (subtle bug, breaking input, defended trade-off, proof). */
export const isAdversarial = (kind: string) => DRILLS[5].includes(kind)

/**
 * The drill kind for a question at `targetLevel`: the mode's favourites first, then
 * the rest, rotating by how many questions were asked, never the same as last time.
 */
export function chooseKind(targetLevel: number, mode: Mode, asked: number, lastKind: string | null): string {
  const t = Math.min(Math.max(targetLevel, 1), MAX_LEVEL)
  const all = DRILLS[t]
  const fav = (MODE_FAVOURS[mode] ?? []).filter((k) => all.includes(k))
  const ordered = [...fav, ...all.filter((k) => !fav.includes(k))]
  const options = ordered.length > 1 ? ordered.filter((k) => k !== lastKind) : ordered
  return options[asked % options.length]
}

// ---------- what to ask next ----------

export interface SkillRef {
  id: string
  state: SkillState
  /** Likely exam weight (the app uses the number of pages the skill covers). Default 1. */
  weight?: number
  /** Open misconceptions on this skill (cram favours them). Default 0. */
  openMistakes?: number
}

// ---------- cram ----------

/** Cram score: (likely exam weight + open misconceptions) × gap to level 4. 0 = nothing to gain. */
export function cramScore(k: SkillRef): number {
  const gap = Math.max(0, 4 - k.state.level)
  return (Math.max(1, k.weight ?? 1) + 2 * (k.openMistakes ?? 0)) * gap
}

/**
 * Cram mode (skill: "Cram mode"): rank skills by exam weight × gap to level 4 and
 * keep the highest-yield ones (at least 3, at most half rounded up when there are
 * more). The rest are skipped. Ties keep map order.
 */
export function cramPlan(skills: SkillRef[]): { ranked: string[]; skipped: string[] } {
  const scored = skills.map((k, i) => ({ id: k.id, score: cramScore(k), i })).filter((x) => x.score > 0)
  scored.sort((a, b) => b.score - a.score || a.i - b.i)
  const keep = Math.min(scored.length, Math.max(3, Math.ceil(skills.length / 2)))
  const ranked = scored.slice(0, keep).map((x) => x.id)
  return { ranked, skipped: skills.map((k) => k.id).filter((id) => !ranked.includes(id)) }
}

export interface SessionInfo {
  mode: Mode
  today: string
  /** Questions asked on the focus skill since the last interleaved one. */
  sinceInterleave: number
  /** Total questions this session (rotates drill kinds). */
  asked: number
  lastKind: string | null
  /** Skills with open misconceptions (prioritised for review). */
  withMistakes: Set<string>
  /** Skills that are lower than they were at some point (prioritised for review). */
  dropped: Set<string>
}

export interface QuestionPlan {
  skillId: string
  targetLevel: number
  kind: string
  adversarial: boolean
  isReview: boolean
}

/** Interleave one earlier-skill question after this many on the focus skill (4-5). */
export const INTERLEAVE_AFTER = 4

/**
 * The next question. Usually on the focus skill at its next level. Every
 * INTERLEAVE_AFTER questions, or when a review is due, one goes to another skill:
 * due reviews first, then skills that dropped or have open misconceptions, then the
 * lowest. A review question is asked at that skill's current level.
 */
export function nextQuestion(skills: SkillRef[], focusId: string, s: SessionInfo): QuestionPlan {
  const focus = skills.find((k) => k.id === focusId) ?? skills[0]
  // A focus skill that is due for review gets its review question first.
  if (isDue(focus.state.review, s.today)) {
    const target = Math.max(1, focus.state.level)
    const kind = chooseKind(target, s.mode, s.asked, s.lastKind)
    return { skillId: focus.id, targetLevel: target, kind, adversarial: isAdversarial(kind), isReview: true }
  }
  // In cram mode, interleaving stays among the high-yield skills (and due reviews).
  const pool = s.mode === 'cram' ? cramPool(skills, s.today) : skills
  const others = pool.filter((k) => k.id !== focus.id)
  const due = others.filter((k) => isDue(k.state.review, s.today))
  const interleave = others.length > 0 && (s.sinceInterleave >= INTERLEAVE_AFTER || (due.length > 0 && s.sinceInterleave >= 1))
  if (interleave) {
    const score = (k: SkillRef) =>
      (isDue(k.state.review, s.today) ? 0 : 10) + (s.dropped.has(k.id) ? 0 : 3) + (s.withMistakes.has(k.id) ? 0 : 2) + k.state.level / 10
    const pick = [...others].sort((a, b) => score(a) - score(b) || a.id.localeCompare(b.id))[0]
    const target = Math.max(1, pick.state.level)
    const kind = chooseKind(target, s.mode, s.asked, s.lastKind)
    return { skillId: pick.id, targetLevel: target, kind, adversarial: isAdversarial(kind), isReview: true }
  }
  const target = Math.min(MAX_LEVEL, focus.state.level + 1)
  const kind = chooseKind(target, s.mode, s.asked, s.lastKind)
  return { skillId: focus.id, targetLevel: target, kind, adversarial: isAdversarial(kind), isReview: false }
}

// ---------- final assessment (F-20) ----------

export interface AssessmentItem {
  skillId: string
  targetLevel: number
  kind: string
  adversarial: boolean
  /** Asks the user to read a diagram, table, trace or code shown in the question. */
  visual: boolean
}

export const ASSESS_MIN = 6
export const ASSESS_MAX = 10

/**
 * The final assessment (skill: "Final assessment"): 6-10 mixed questions, one per
 * subskill (with more than 10, the 10 lowest; with fewer than 6, the lowest get a
 * second), each at that skill's next level, at least one level-5 question (on the
 * strongest skill) and at least one with a visual to interpret. Map order, so the
 * questions mix subskills.
 */
export function assessmentPlan(skills: SkillRef[], mode: Mode): AssessmentItem[] {
  if (!skills.length) return []
  const byLevel = skills.map((k, i) => ({ k, i })).sort((a, b) => a.k.state.level - b.k.state.level || a.i - b.i)
  const chosen = (skills.length > ASSESS_MAX ? byLevel.slice(0, ASSESS_MAX) : byLevel).sort((a, b) => a.i - b.i).map((x) => x.k)
  const order = [...chosen]
  for (let r = 0; order.length < ASSESS_MIN; r++) order.push(byLevel[r % byLevel.length].k)
  const items: AssessmentItem[] = []
  let last: string | null = null
  order.forEach((k, i) => {
    const target = Math.min(MAX_LEVEL, Math.max(1, k.state.level + 1))
    const kind = chooseKind(target, mode, i, last)
    last = kind
    items.push({ skillId: k.id, targetLevel: target, kind, adversarial: isAdversarial(kind), visual: false })
  })
  // At least one level-5 question, on the strongest skill.
  if (!items.some((q) => q.targetLevel === MAX_LEVEL && q.adversarial)) {
    const top = items.reduce((best, q, i) => {
      const lv = skills.find((k) => k.id === q.skillId)!.state.level
      return lv > best.lv ? { i, lv } : best
    }, { i: 0, lv: -1 }).i
    const kind = DRILLS[MAX_LEVEL][top % DRILLS[MAX_LEVEL].length]
    items[top] = { ...items[top], targetLevel: MAX_LEVEL, kind, adversarial: true }
  }
  // And one with a visual: a trace, state table or diagram question if there is one.
  const visualKinds = ['trace', 'state-table', 'diagram-next-step', 'predict-output']
  const v = items.findIndex((q) => visualKinds.includes(q.kind))
  const plain = items.findIndex((q) => !q.adversarial)
  items[v >= 0 ? v : plain >= 0 ? plain : 0].visual = true
  return items
}

function cramPool(skills: SkillRef[], today: string): SkillRef[] {
  const { ranked } = cramPlan(skills)
  return skills.filter((k) => ranked.includes(k.id) || isDue(k.state.review, today))
}

/**
 * Default focus: a skill due for review today, else the first skill in map order
 * (foundations first) below the target. In cram mode: the highest-yield skill.
 */
export function defaultFocus(skills: SkillRef[], mode: Mode, today?: string): string | null {
  if (today) {
    const due = skills.find((k) => isDue(k.state.review, today))
    if (due) return due.id
  }
  if (mode === 'cram') {
    const top = cramPlan(skills).ranked[0]
    if (top) return top
  }
  const target = targetFor(mode)
  return (skills.find((k) => k.state.level < target) ?? skills[0])?.id ?? null
}
