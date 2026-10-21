// Publication audit of web/site: what Vercel would serve to anyone.
//   node scripts/check-public.mjs
// Runs at the end of `npm run build`, so a deploy fails instead of publishing
// private material. Fails on: file types outside the allowlist, source maps,
// docs or source code, owner/server/rubric paths, and private markers in the
// built public app or anywhere in the site's text files.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const site = fileURLToPath(new URL('../site', import.meta.url))
const problems = []

// PNGs and PDFs are served from R2, so one in the deploy means something regressed.
const SITE_TYPES = new Set(['.html', '.json', '.ico'])
const APP_TYPES = new Set(['.html', '.js', '.css', '.woff', '.woff2', '.ttf'])
const BAD_PATH = /(^|\/)(owner|private|server|api|rubrics?|python files|\.claude|node_modules)(\/|$)|IMPLE2|REDESIGN_PLAN|README|\.env|\.map$|\.py$|\.md$|\.mjs$|\.tsx?$/i
// Anywhere in the site's text: the private plan, secrets, provider details.
const EVERYWHERE = [/IMPLE2/, /OWNER_(KEY|SESSION)/, /OPENROUTER_API_KEY/, /sk-or-v1-/, /topicalpaper-marking\//, /typesafe\/jev/i, /alpha\/decisions/]
// In the built public app: anything naming the owner side at all. (Question
// files may name their extraction model; that provenance is public.)
const IN_APP = [/gpt-6-luna/i, /\/owner\b/, /owner\/api/, /\bJev\b/, /\bLuna\b/, /rubric/i, /Response panel/i, /Saved sets/i, /AI (marking|originally)/i]

function walk(rel) {
  for (const entry of readdirSync(path.join(site, rel), { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (BAD_PATH.test(`${relPath}/`)) problems.push(`private-looking folder published: ${relPath}/`)
      walk(relPath)
      continue
    }
    const inApp = relPath.startsWith('app/')
    const ext = path.extname(entry.name).toLowerCase()
    if (!(inApp ? APP_TYPES : SITE_TYPES).has(ext)) problems.push(`unexpected file type published: ${relPath}`)
    if (BAD_PATH.test(relPath)) problems.push(`private-looking file published: ${relPath}`)
    if (!['.html', '.js', '.css', '.json'].includes(ext)) continue
    const text = readFileSync(path.join(site, relPath), 'utf8')
    for (const marker of [...EVERYWHERE, ...(inApp ? IN_APP : [])]) {
      if (marker.test(text)) problems.push(`${relPath} contains ${marker}`)
    }
  }
}

walk('')
if (problems.length) {
  console.error(`public site audit failed:\n${problems.slice(0, 50).join('\n')}${problems.length > 50 ? `\n… and ${problems.length - 50} more` : ''}`)
  process.exit(1)
}
console.log('public site audit: OK')
