import { writeStorage } from './storage'

// Shared with the classic pages' inline scripts (build_classic_html.py and the
// root index.html): only an explicit 'classic' choice keeps the original home page.
export const VIEW_KEY = 'tp:view'

export function rememberAppView() {
  writeStorage(VIEW_KEY, 'app')
}

/** The classic page equivalent to an app location; `?view=classic` makes it remember the choice. */
export function classicHref(subject?: string, topicSlug?: string, answerId?: string | null): string {
  if (subject && topicSlug) {
    const page = answerId ? 'answers.html' : 'questions.html'
    return `/${subject}/${topicSlug}/${page}?view=classic${answerId ? `#${encodeURIComponent(answerId)}` : ''}`
  }
  if (subject) return `/${subject}/index.html?view=classic`
  return '/?view=classic'
}
