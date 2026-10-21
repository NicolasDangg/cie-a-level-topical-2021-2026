// Assemble the deployable site in web/site/: the built app is already in
// site/app (vite build); this hard-links the published repo files next to it
// at their current paths, so classic pages and content/ JSON keep their URLs.
// PNG crops and PDFs are not deployed: they are served from R2
// (img.topicalpaper.me, uploaded by python files/upload_assets.py) and
// vercel.json redirects their old site paths there. Hard links cost no disk
// and almost no time; if the filesystem refuses (e.g. across devices) it
// falls back to copying.
//
// Publication is an allowlist: only the entries in PUBLISH, and inside them
// only PUBLIC_TYPES. Source code, docs, server code, private rubrics and the
// owner build (web/private) are never published; anything new in the repo
// stays private until it is added here.
import { copyFileSync, linkSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PRACTICE_SUBJECTS, practiceIndex } from '../build/practice-index.mjs'

const repo = fileURLToPath(new URL('../..', import.meta.url))
const site = fileURLToPath(new URL('../site', import.meta.url))
// Top-level entries that are published, and the file types published inside them.
const PUBLISH = new Set(['index.html', 'favicon.ico', 'content', '9618', '9702', '9990', '9231', '9700', '9701'])
const PUBLIC_TYPES = new Set(['.html', '.json', '.ico'])

if (!statSync(path.join(site, 'app', 'index.html'), { throwIfNoEntry: false })) {
  throw new Error('site/app/index.html missing: run `vite build` first')
}
for (const entry of readdirSync(site)) {
  if (entry !== 'app') rmSync(path.join(site, entry), { recursive: true, force: true })
}

let linked = 0
let copied = 0
let bytes = 0
const started = performance.now()

function walk(rel) {
  for (const entry of readdirSync(path.join(repo, rel), { withFileTypes: true })) {
    if (rel === '' && entry.name === 'app') throw new Error('repo has an app/ folder; it would collide with the built app')
    if (rel === '' && !PUBLISH.has(entry.name)) continue
    // Hidden files and folders (.env, .DS_Store, caches) never ship.
    if (entry.name.startsWith('.') || entry.name === '__pycache__') continue
    const relPath = path.join(rel, entry.name)
    if (entry.isDirectory()) {
      mkdirSync(path.join(site, relPath), { recursive: true })
      walk(relPath)
    } else if (entry.isFile() && PUBLIC_TYPES.has(path.extname(entry.name).toLowerCase())) {
      const from = path.join(repo, relPath)
      const to = path.join(site, relPath)
      bytes += statSync(from).size
      try {
        linkSync(from, to)
        linked++
      } catch (err) {
        if (!['EXDEV', 'EPERM', 'ENOTSUP'].includes(err.code)) throw err
        copyFileSync(from, to)
        copied++
      }
    }
  }
}

walk('')
// Generated, not linked: which reviewed questions practice sets may use.
for (const subject of PRACTICE_SUBJECTS) {
  const file = path.join(site, 'content', subject, 'practice.json')
  writeFileSync(file, JSON.stringify(practiceIndex(repo, subject)))
}
const ms = Math.round(performance.now() - started)
console.log(`assembled site/: ${linked} linked, ${copied} copied, ${(bytes / 2 ** 20).toFixed(0)} MB in ${ms} ms`)
