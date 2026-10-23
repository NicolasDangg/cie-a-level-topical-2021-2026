import { ArrowLeft } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router'
import { AppShell, PageError, PageLoading } from '../../components/AppShell'
import { SUBJECTS, isSubject, loadTopic, useResource } from '../../content/api'
import { classicHref } from '../../lib/view-choice'
import NotFound from '../NotFound'
import { PanelBody } from './AnswerPanel'
import { applyFilters, readFilters } from './filters'

// Every mark scheme in a topic on one page, in question order. Honours the
// topic page's filters (?year=… etc.) so a filtered set can be marked together.
export default function MarkScheme() {
  const { subject = '', topicSlug = '' } = useParams()
  if (!isSubject(subject)) return <NotFound />
  return <MarkSchemePage key={`${subject}/${topicSlug}`} subject={subject} slug={topicSlug} />
}

function MarkSchemePage({ subject, slug }: { subject: string; slug: string }) {
  const [params] = useSearchParams()
  const subjectName = SUBJECTS.find((s) => s.code === subject)?.name ?? subject
  const topic = useResource(`topic:${subject}/${slug}`, () => loadTopic(subject, slug))
  const topicHref = `/${subject}/${slug}${params.size ? `?${params}` : ''}`
  const crumbs = [
    { label: `${subject} ${subjectName}`, to: `/${subject}` },
    { label: topic.status === 'ready' ? topic.data.topic.label : 'Topic', to: topicHref },
    { label: 'Mark scheme' },
  ]

  if (topic.status === 'error' && topic.error.kind === 'not_found') return <NotFound />

  const shown = topic.status === 'ready' ? applyFilters(topic.data.questions, readFilters(params)).shown : []
  return (
    <AppShell crumbs={crumbs} classicHref={classicHref(subject, slug, shown[0]?.id)}>
      {topic.status === 'loading' && <PageLoading label="Loading mark schemes" />}
      {topic.status === 'error' && (
        <PageError title="These mark schemes didn't load" detail="Check your connection and try again." onRetry={topic.retry} />
      )}
      {topic.status === 'ready' && (
        <main id="main" className="mx-auto max-w-[var(--measure)] px-4 pb-16 pt-8 lg:pt-10">
          <header className="mb-6 border-b border-rule pb-4">
            <h1 className="m-0 text-3xl font-semibold tracking-tight">{topic.data.topic.label} · Mark scheme</h1>
            <p className="m-0 mt-1.5 text-sm text-ink-muted">
              <span className="font-mono">{subject}</span> {subjectName} · {shown.length} question{shown.length === 1 ? '' : 's'}
            </p>
            <Link
              to={topicHref}
              className="mt-3 inline-flex items-center gap-1.5 text-sm text-ink-muted underline decoration-rule-strong underline-offset-2 hover:text-ink"
              data-print="hide"
            >
              <ArrowLeft size={14} aria-hidden /> Back to questions
            </Link>
          </header>
          {shown.length === 0 ? (
            <p className="m-0 text-sm text-ink-muted">No questions match these filters.</p>
          ) : (
            <div className="flex flex-col gap-10">
              {shown.map((q) => (
                <section key={q.id} id={q.id} aria-labelledby={`${q.id}-ms`} className="rounded-lg border border-rule bg-paper p-5">
                  <PanelBody
                    question={q}
                    title={
                      <h2 id={`${q.id}-ms`} className="m-0 text-xl font-semibold">
                        Question {q.question_number}
                      </h2>
                    }
                  />
                </section>
              ))}
            </div>
          )}
        </main>
      )}
    </AppShell>
  )
}
