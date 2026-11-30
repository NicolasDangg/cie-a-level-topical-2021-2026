import { ArrowRight, FileCheck, FileDown, Minus, Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { AppShell, PageError, PageLoading } from '../components/AppShell'
import { SUBJECTS, isSubject, loadSubject, loadTopic, useResource } from '../content/api'
import { mergeMarkSchemes, mergeQuestionPdfs, savePdf } from '../lib/question-pdf'
import { classicHref } from '../lib/view-choice'
import { readDone } from './answers'
import type { Question, TopicFile } from '../content/types'
import { MAX_SET, MINUTES_PER_MARK, loadPractice, pickSet, setHref, topicsLabel, yearOf, type Mode, type Order } from './data'

const MODES: { id: Mode; label: string; desc: string }[] = [
  { id: 'practice', label: 'Practice', desc: 'Check each question as you go. The mark scheme opens when you check.' },
  { id: 'test', label: 'Test', desc: 'Timed. Flag questions to revisit. Mark scheme at the end.' },
]

// Build a practice set: subject, topics, how many questions from each, how to be marked;
// or the same picks as one printable PDF.
export default function Picker() {
  const [params, setParams] = useSearchParams()
  const subject = isSubject(params.get('subject') ?? '') ? params.get('subject')! : SUBJECTS[0].code
  const index = useResource(`subject:${subject}`, () => loadSubject(subject))
  const practice = useResource(`practice:${subject}`, () => loadPractice(subject))

  return (
    <AppShell crumbs={[{ label: 'Practice sets' }]} classicHref={classicHref()}>
      <main id="main">
        {index.status === 'error' || practice.status === 'error' ? (
          <PageError
            title="Practice sets aren't available right now"
            detail="The list of questions didn't load. Check your connection and try again."
            onRetry={index.status === 'error' ? index.retry : practice.status === 'error' ? practice.retry : undefined}
          />
        ) : index.status !== 'ready' || practice.status !== 'ready' ? (
          <PageLoading label="Loading topics" />
        ) : (
          <SetBuilder
            key={subject}
            subject={subject}
            topics={index.data.topics.map((t) => {
              const pool = practice.data.topics[t.slug] ?? []
              const marks = pool.reduce((n, q) => n + q.marks, 0)
              return { slug: t.slug, label: t.label, pool, mean: pool.length ? marks / pool.length : 0, printable: t.distinct_count }
            })}
            years={[...new Set(index.data.papers.map((p) => p.year))].sort()}
            initialTopics={(params.get('topic') ?? '').split(',').filter(Boolean)}
            onSubject={(code) => setParams({ subject: code }, { replace: true })}
            onTopics={(slugs) => setParams(slugs.length ? { subject, topic: slugs.join(',') } : { subject }, { replace: true })}
          />
        )}
      </main>
    </AppShell>
  )
}

/** `pool`: questions checked for practice sets. `printable`: every question in the topic, repeats left out, for the PDF. */
type TopicChoice = { slug: string; label: string; pool: { id: string; marks: number }[]; mean: number; printable: number }

type PdfState = { kind: 'idle' } | { kind: 'working'; done: number; total: number } | { kind: 'error'; message: string }

const DEFAULT_COUNT = 5

const ORDERS: { id: Order; label: string }[] = [
  { id: 'random', label: 'Random' },
  { id: 'newest', label: 'Newest first' },
]

/** The questions a topic can print: one of each repeated question, with a PDF. */
const printableOf = (file: TopicFile) => file.questions.filter((q) => q.pdf_path && q.duplicate_of === null)

function SetBuilder({
  subject,
  topics,
  years,
  initialTopics,
  onSubject,
  onTopics,
}: {
  subject: string
  topics: TopicChoice[]
  years: number[]
  initialTopics: string[]
  onSubject: (code: string) => void
  onTopics: (slugs: string[]) => void
}) {
  const navigate = useNavigate()
  const subjectName = SUBJECTS.find((s) => s.code === subject)?.name ?? subject
  const usable = topics.filter((t) => t.printable > 0)
  // How many questions to take from each chosen topic; a topic is chosen when it has an entry.
  const [counts, setCounts] = useState<Record<string, number>>(() => {
    const linked = usable.filter((t) => initialTopics.includes(t.slug))
    const first = linked.length ? linked : [usable.find((t) => t.pool.length > 0) ?? usable[0]].filter(Boolean)
    return Object.fromEntries(first.map((t) => [t.slug, Math.min(DEFAULT_COUNT, t.printable)]))
  })
  const [mode, setMode] = useState<Mode>('test')
  const [preferUnseen, setPreferUnseen] = useState(true)
  const [pdf, setPdf] = useState<PdfState>({ kind: 'idle' })
  const [scheme, setScheme] = useState<PdfState>({ kind: 'idle' })
  // The questions in the last PDF built, so its mark scheme matches the same random draw.
  const [built, setBuilt] = useState<{ questions: Question[]; title: string; filename: string } | null>(null)
  const [order, setOrder] = useState<Order>('random')
  // Optional year range; both ends included.
  const [from, setFrom] = useState(years[0])
  const [to, setTo] = useState(years[years.length - 1])
  const yearsLimited = from !== years[0] || to !== years[years.length - 1]
  const inRange = (year: number) => year >= from && year <= to
  const done = useMemo(() => readDone(subject), [subject])

  // The chosen topics' full question lists, for counts within the year range.
  const [files, setFiles] = useState<Record<string, TopicFile>>({})
  const chosenSlugs = usable.filter((t) => counts[t.slug] !== undefined).map((t) => t.slug)
  useEffect(() => {
    for (const slug of chosenSlugs) {
      if (files[slug]) continue
      loadTopic(subject, slug)
        .then((file) => setFiles((f) => ({ ...f, [slug]: file })))
        .catch(() => {}) // The count falls back to the topic's total; Build a PDF reports a failed load.
    }
  }, [chosenSlugs.join(','), subject]) // oxlint-disable-line react-hooks/exhaustive-deps

  // In the order of the topic list, whatever order they were ticked in.
  const chosen = usable
    .filter((t) => counts[t.slug] !== undefined)
    .map((t) => {
      const file = files[t.slug]
      const available = file ? printableOf(file).filter((q) => inRange(q.year)).length : t.printable
      const pool = t.pool.filter((q) => inRange(yearOf(q.id)))
      return { ...t, pool, available, count: Math.min(counts[t.slug], available) }
    })
  const pdfCount = chosen.reduce((n, t) => n + t.count, 0)
  // A practice set uses only questions checked for practice, up to MAX_SET in all.
  const practiceParts = chosen.map((t) => ({ topic: t, count: Math.min(t.count, t.pool.length) })).filter((p) => p.count > 0)
  const practiceWanted = practiceParts.reduce((n, p) => n + p.count, 0)
  const practiceCount = Math.min(MAX_SET, practiceWanted)
  const marks = Math.round(practiceParts.reduce((n, p) => n + p.count * p.topic.mean, 0) * (practiceWanted ? practiceCount / practiceWanted : 0))
  const shortOfPractice = practiceWanted < pdfCount

  const update = (next: Record<string, number>) => {
    setCounts(next)
    onTopics(usable.filter((t) => next[t.slug] !== undefined).map((t) => t.slug))
  }
  const toggle = (t: TopicChoice) => {
    const next = { ...counts }
    if (next[t.slug] !== undefined) delete next[t.slug]
    else next[t.slug] = Math.min(DEFAULT_COUNT, t.printable)
    update(next)
  }
  const setCount = (slug: string, max: number, n: number) => update({ ...counts, [slug]: Math.max(1, Math.min(max, Math.round(n) || 1)) })

  const start = () => {
    if (!practiceCount) return
    const ids = practiceParts.flatMap((p) => pickSet(p.topic.pool, p.count, done, preferUnseen, order)).slice(0, MAX_SET)
    const used = practiceParts.filter((p) => p.topic.pool.some((q) => ids.includes(q.id))).map((p) => p.topic.slug)
    navigate(setHref({ subject, topic: used.join(','), ids, mode }))
  }

  const buildPdf = async () => {
    if (!chosen.length) return
    setPdf({ kind: 'working', done: 0, total: pdfCount })
    try {
      const loaded = await Promise.all(chosen.map((t) => loadTopic(subject, t.slug)))
      // Each topic's picks, in the topic page's order (newest papers first), one topic after another.
      const questions = loaded.flatMap((file, i) => {
        const printable = printableOf(file).filter((q) => inRange(q.year))
        const picked = new Set(pickSet(printable, chosen[i].count, done, preferUnseen, order))
        return printable.filter((q) => picked.has(q.id))
      })
      if (!questions.length) throw new Error('nothing to print')
      const range = !yearsLimited ? '' : from === to ? ` · ${from}` : ` · ${from}–${to}`
      const label = topicsLabel(loaded.map((f) => f.topic.label)) + range
      const suffix = !yearsLimited ? '' : from === to ? `-${from}` : `-${from}-${to}`
      const filename = `${chosen.length === 1 ? chosen[0].slug : `${subject}-practice-set`}${suffix}.pdf`
      const title = `${subject} ${subjectName} · ${label}`
      const bytes = await mergeQuestionPdfs(questions, title, (n) => setPdf({ kind: 'working', done: n, total: questions.length }))
      savePdf(bytes, filename)
      setBuilt({ questions, title, filename })
      setScheme({ kind: 'idle' })
      setPdf({ kind: 'idle' })
    } catch {
      setPdf({ kind: 'error', message: "The PDF couldn't be made. Check your connection and try again." })
    }
  }
  const working = pdf.kind === 'working'

  const buildMarkScheme = async () => {
    if (!built) return
    const total = new Set(built.questions.flatMap((q) => q.answer.image_paths)).size
    setScheme({ kind: 'working', done: 0, total })
    try {
      const bytes = await mergeMarkSchemes(built.questions, `${built.title} · Mark scheme`, `${subject} ${subjectName}`, (n) =>
        setScheme({ kind: 'working', done: n, total }),
      )
      savePdf(bytes, built.filename.replace(/\.pdf$/, '-mark-scheme.pdf'))
      setScheme({ kind: 'idle' })
    } catch {
      setScheme({ kind: 'error', message: "The mark scheme couldn't be made. Check your connection and try again." })
    }
  }
  const schemeWorking = scheme.kind === 'working'

  return (
    <div className="grid lg:min-h-[calc(100dvh-3.5rem)] lg:grid-cols-[15rem_minmax(0,1fr)_24rem]">
      <nav aria-label="Subject" className="flex gap-1 border-rule px-4 pt-6 max-lg:overflow-x-auto lg:flex-col lg:border-r lg:px-5 lg:py-7">
        <span className="mb-2 hidden text-xs font-medium text-ink-muted lg:block">Subject</span>
        {SUBJECTS.map((s) => {
          const on = s.code === subject
          return (
            <button
              key={s.code}
              type="button"
              aria-pressed={on}
              onClick={() => onSubject(s.code)}
              className={`flex shrink-0 items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left text-sm ${on ? 'bg-surface font-medium text-ink' : 'text-ink-muted hover:text-ink'}`}
            >
              <span>{s.name}</span>
              <span className="font-mono text-xs text-ink-faint">{s.code}</span>
            </button>
          )
        })}
      </nav>

      <section aria-labelledby="build-title" className="min-w-0 px-4 py-6 sm:px-8 lg:px-12 lg:py-9">
        <h1 id="build-title" className="m-0 text-3xl font-semibold tracking-tight">
          Build a practice set
        </h1>
        <p className="m-0 mt-2 max-w-[62ch] text-[15px] text-ink-muted">
          Pick one or more topics. We take past-paper questions from each, at random or newest first, and never the same question twice in a set. Practise them here, or print them as one PDF.
        </p>

        <fieldset className="m-0 mt-6 border-0 border-t border-rule p-0">
          <legend className="sr-only">Topics</legend>
          {topics.map((t) => {
            const on = counts[t.slug] !== undefined
            const disabled = t.printable === 0
            return (
              <label
                key={t.slug}
                className={`grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-3.5 border-b border-rule px-3 py-3 sm:grid-cols-[1rem_minmax(0,1fr)_8rem_9rem] ${
                  disabled ? 'cursor-not-allowed text-ink-muted' : on ? 'cursor-pointer bg-accent-tint' : 'cursor-pointer hover:bg-surface'
                }`}
              >
                <input
                  type="checkbox"
                  name="topic"
                  value={t.slug}
                  checked={on}
                  disabled={disabled}
                  onChange={() => toggle(t)}
                  className="h-3.5 w-3.5 accent-[var(--color-accent)]"
                />
                <span className="text-[15px]">{t.label}</span>
                {disabled ? (
                  <span className="text-right text-xs text-ink-muted sm:col-span-2">No questions yet</span>
                ) : (
                  <>
                    <span className="text-right font-mono text-[13px] text-ink-muted">
                      {t.printable} question{t.printable === 1 ? '' : 's'}
                    </span>
                    <span className="text-right font-mono text-[13px] text-ink-faint max-sm:hidden">
                      {t.pool.length ? `${t.pool.length} to practise` : 'PDF only'}
                    </span>
                  </>
                )}
              </label>
            )
          })}
        </fieldset>
      </section>

      <aside aria-label="Your set" className="flex flex-col gap-6 bg-surface px-5 py-7 sm:px-7 lg:sticky lg:top-14 lg:h-[calc(100dvh-3.5rem)] lg:overflow-y-auto">
        {!usable.length ? (
          <p className="m-0 text-sm text-ink-muted">No topic in this subject has questions yet.</p>
        ) : (
          <>
            <div>
              <p className="m-0 text-xs font-medium text-ink-muted">Your set</p>
              <h2 className="m-0 mt-1 text-xl font-semibold">{chosen.length ? topicsLabel(chosen.map((t) => t.label)) : 'Pick a topic'}</h2>
            </div>

            {chosen.length > 0 && (
              <div>
                <p className="m-0 text-[15px] font-medium">Questions per topic</p>
                <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
                  {chosen.map((t) => (
                    <li key={t.slug} className="flex items-center justify-between gap-3 rounded-lg bg-paper px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--color-rule)]">
                      <span className="min-w-0">
                        <span className="block truncate text-sm">{t.label}</span>
                        <span className="block font-mono text-xs text-ink-faint">
                          {t.available ? `of ${t.available}` : yearsLimited ? 'none in these years' : 'none yet'}
                        </span>
                      </span>
                      <Stepper label={`Questions from ${t.label}`} value={t.count} max={t.available} onChange={(n) => setCount(t.slug, t.available, n)} />
                    </li>
                  ))}
                </ul>
                <p className="m-0 mt-3 text-sm">
                  <span className="font-mono">
                    {pdfCount} question{pdfCount === 1 ? '' : 's'}
                  </span>
                  {practiceCount > 0 && (
                    <span className="text-ink-muted">
                      {' '}
                      · ≈ {marks} marks online, about {Math.round(marks * MINUTES_PER_MARK)} min at exam pace
                    </span>
                  )}
                </p>
                {shortOfPractice && (
                  <p className="m-0 mt-1 text-xs text-ink-muted">
                    {practiceWanted
                      ? `Only ${practiceWanted} of these are checked for practising online yet. The PDF has all ${pdfCount}.`
                      : 'None of these are checked for practising online yet. You can still print them.'}
                  </p>
                )}
                {practiceWanted > MAX_SET && <p className="m-0 mt-1 text-xs text-ink-muted">Sets online stop at {MAX_SET} questions.</p>}
              </div>
            )}

            <div className="flex flex-col gap-4">
              <fieldset className="m-0 border-0 p-0">
                <legend className="mb-2 text-[15px] font-medium">Which questions</legend>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-paper p-1 shadow-[inset_0_0_0_1px_var(--color-rule)]">
                  {ORDERS.map((o) => (
                    <label
                      key={o.id}
                      className={`flex h-9 cursor-pointer items-center justify-center rounded-md text-sm has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent ${o.id === order ? 'bg-ink font-medium text-desk' : 'text-ink-muted hover:text-ink'}`}
                    >
                      <input type="radio" name="order" className="sr-only" checked={o.id === order} onChange={() => setOrder(o.id)} />
                      {o.label}
                    </label>
                  ))}
                </div>
              </fieldset>

              {years.length > 1 && (
                <fieldset className="m-0 border-0 p-0">
                  <legend className="mb-2 flex w-full items-baseline justify-between text-[15px] font-medium">
                    <span>Years</span>
                    {yearsLimited && (
                      <button
                        type="button"
                        onClick={() => {
                          setFrom(years[0])
                          setTo(years[years.length - 1])
                        }}
                        className="text-xs font-normal text-ink-muted underline decoration-rule-strong underline-offset-2 hover:text-ink"
                      >
                        All years
                      </button>
                    )}
                  </legend>
                  <div className="flex items-center gap-2 text-sm">
                    <YearSelect label="From year" value={from} years={years} onChange={(y) => { setFrom(y); if (y > to) setTo(y) }} />
                    <span className="text-ink-muted">to</span>
                    <YearSelect label="To year" value={to} years={years} onChange={(y) => { setTo(y); if (y < from) setFrom(y) }} />
                  </div>
                </fieldset>
              )}
            </div>

            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-2 text-[15px] font-medium">Marking</legend>
              <div className="flex flex-col gap-2">
                {MODES.map((m) => (
                  <label
                    key={m.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-lg bg-paper px-3.5 py-3 ${m.id === mode ? 'shadow-[inset_0_0_0_1.5px_var(--color-accent)]' : 'shadow-[inset_0_0_0_1px_var(--color-rule)]'}`}
                  >
                    <input
                      type="radio"
                      name="mode"
                      checked={m.id === mode}
                      onChange={() => setMode(m.id)}
                      className="mt-1 h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]"
                    />
                    <span>
                      <span className="block text-[15px] font-medium">{m.label}</span>
                      <span className="block text-[13px] leading-snug text-ink-muted">{m.desc}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="flex cursor-pointer items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={preferUnseen}
                onChange={(e) => setPreferUnseen(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--color-ink)]"
              />
              Prefer questions I haven't answered yet
            </label>

            <span className="flex-1" />
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={buildPdf}
                disabled={!pdfCount || working}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-ink bg-paper text-[15px] font-medium text-ink hover:bg-desk disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-progress"
                aria-busy={working}
              >
                <FileDown size={16} aria-hidden />
                {working ? `Preparing ${pdf.done}/${pdf.total}` : 'Build a PDF'}
              </button>
              <span role="status" className={pdf.kind === 'error' ? 'text-center text-sm text-ink-muted' : 'sr-only'}>
                {pdf.kind === 'error' ? pdf.message : working ? 'Preparing PDF' : ''}
              </span>
              {built && (
                <>
                  <button
                    type="button"
                    onClick={buildMarkScheme}
                    disabled={schemeWorking || working}
                    aria-busy={schemeWorking}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-rule-strong bg-paper text-[15px] font-medium text-ink hover:bg-desk disabled:cursor-not-allowed disabled:opacity-50 aria-busy:cursor-progress"
                  >
                    <FileCheck size={16} aria-hidden />
                    {schemeWorking ? `Preparing ${scheme.done}/${scheme.total}` : 'Download mark scheme'}
                  </button>
                  <p className="m-0 text-center text-xs text-ink-muted">
                    For the {built.questions.length} question{built.questions.length === 1 ? '' : 's'} in the PDF you just built.
                  </p>
                  <span role="status" className={scheme.kind === 'error' ? 'text-center text-sm text-ink-muted' : 'sr-only'}>
                    {scheme.kind === 'error' ? scheme.message : schemeWorking ? 'Preparing mark scheme' : ''}
                  </span>
                </>
              )}
              <button
                type="button"
                onClick={start}
                disabled={!practiceCount}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent text-[15px] font-medium text-desk hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Start {practiceCount} question{practiceCount === 1 ? '' : 's'} <ArrowRight size={16} aria-hidden />
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  )
}

function YearSelect({ label, value, years, onChange }: { label: string; value: number; years: number[]; onChange: (y: number) => void }) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="h-9 flex-1 rounded-md border border-rule-strong bg-paper px-2 font-mono text-sm text-ink"
    >
      {years.map((y) => (
        <option key={y} value={y}>
          {y}
        </option>
      ))}
    </select>
  )
}

function Stepper({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (n: number) => void }) {
  const button = 'inline-flex h-8 w-8 items-center justify-center rounded-md text-ink hover:bg-desk disabled:opacity-40 disabled:hover:bg-transparent'
  return (
    <span role="group" aria-label={label} className="inline-flex shrink-0 items-center gap-1">
      <button type="button" className={button} onClick={() => onChange(value - 1)} disabled={value <= 1} aria-label="One fewer">
        <Minus size={14} aria-hidden />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        value={value}
        disabled={max === 0}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="h-8 w-12 rounded-md border border-rule-strong bg-paper text-center font-mono text-sm [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
      />
      <button type="button" className={button} onClick={() => onChange(value + 1)} disabled={value >= max} aria-label="One more">
        <Plus size={14} aria-hidden />
      </button>
    </span>
  )
}
