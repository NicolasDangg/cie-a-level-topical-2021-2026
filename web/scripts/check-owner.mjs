// Browser check of the owner side against the built site, served the way
// Vercel serves it (scripts/serve-site.mjs runs the real owner function).
//   npm run build && node scripts/check-owner.mjs [outDir]
// Makes throwaway owner secrets for this run only. Marking calls go to the
// mock provider in server/test/mock-provider.mjs, never a paid API.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { mkdtempSync, writeFileSync as writeFile } from 'node:fs'
import { tmpdir } from 'node:os'
import { makeVerifier } from '../../server/owner/auth.mjs'
import { approveForTest, fixture, FIXTURE_ID } from '../../server/test/helpers.mjs'
import { startMockServer } from '../../server/test/mock-provider.mjs'

const require = createRequire(import.meta.url)
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')
const outDir = path.resolve(process.argv[2] ?? 'screenshots/owner')
mkdirSync(outDir, { recursive: true })
const PORT = 4175
const BASE = `http://localhost:${PORT}`
const KEY = `check-${crypto.randomUUID()}-${crypto.randomUUID()}`
const problems = []
const fail = (msg) => problems.push(msg)
const IGNORED = ['/_vercel/insights/script.js']

// Marking goes to the keyword stand-in over HTTP, with a test rubric approved
// in a temp folder for this run only (OWNER_RUBRICS_DIR is ignored on Vercel).
const MOCK_PORT = 4176
const mock = await startMockServer(MOCK_PORT)
const rubricsDir = mkdtempSync(path.join(tmpdir(), 'owner-check-rubrics-'))
{
  const { question, scheme, rubric } = await fixture()
  mkdirSync(path.join(rubricsDir, '9702'))
  writeFile(path.join(rubricsDir, '9702', `${FIXTURE_ID}.json`), JSON.stringify(approveForTest(rubric, question, scheme)))
}

const server = spawn(process.execPath, [fileURLToPath(new URL('./serve-site.mjs', import.meta.url)), String(PORT)], {
  stdio: 'pipe',
  env: {
    ...process.env,
    VERCEL: '',
    OWNER_KEY_VERIFIER: await makeVerifier(KEY, { N: 2 ** 14 }),
    OWNER_SESSION_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    OWNER_SESSION_VERSION: '1',
    OPENROUTER_API_KEY: 'mock-key',
    OPENROUTER_ORIGIN: `http://localhost:${MOCK_PORT}`,
    OWNER_RUBRICS_DIR: rubricsDir,
  },
})
server.stderr.on('data', (d) => process.stderr.write(d))
await new Promise((resolve) => server.stdout.once('data', resolve))
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' })

async function newPage(name, { width = 1280, height = 860, theme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: { width, height } })
  await context.addInitScript((t) => localStorage.getItem('tp:theme') || localStorage.setItem('tp:theme', t), theme)
  const page = await context.newPage()
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type()) && !/_vercel\/insights|status of 40[14]/.test(m.text())) fail(`${name}: console.${m.type()}: ${m.text()}`)
  })
  page.on('pageerror', (e) => fail(`${name}: page error: ${e.message}`))
  return { context, page }
}

async function axe(page, name) {
  // evaluate() isn't subject to the page's CSP, which forbids inline scripts.
  await page.evaluate(axeSource)
  const { violations } = await page.evaluate(() => window.axe.run(document))
  for (const v of violations) fail(`axe on ${name} ${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).slice(0, 2).join(' | ')})`)
}

async function signIn(page, key = KEY) {
  await page.goto(`${BASE}/owner`, { waitUntil: 'networkidle' })
  await page.getByLabel('Key').fill(key)
  await page.getByRole('button', { name: 'Continue' }).click()
}

try {
  // 1. Public navigation never touches /owner.
  {
    const { context, page } = await newPage('public')
    const owner = []
    page.on('request', (r) => new URL(r.url()).pathname.startsWith('/owner') && owner.push(r.url()))
    for (const p of ['/', '/app/', '/app/9702', '/app/practice']) await page.goto(`${BASE}${p}`, { waitUntil: 'networkidle' })
    if (owner.length) fail(`public pages requested ${owner.join(', ')}`)
    await context.close()
  }

  // 2. The key box: labelled, focused, generic failure, no owner code.
  let appScript
  {
    const { context, page } = await newPage('login')
    const res = await page.goto(`${BASE}/owner`, { waitUntil: 'networkidle' })
    if (!/private, no-store/.test(res.headers()['cache-control'] ?? '')) fail('login page is cacheable')
    if (!(await page.getByRole('dialog', { name: 'Sign in' }).isVisible())) fail('login: no Sign in dialog')
    if (!(await page.getByLabel('Key').evaluate((el) => el === document.activeElement))) fail('login: key field not focused')
    await page.keyboard.press('Escape')
    if (!(await page.getByRole('dialog').isVisible())) fail('login: Escape closed the dialog')
    await axe(page, 'login')
    await page.screenshot({ path: path.join(outDir, 'login.png') })
    await signIn(page, 'not-the-key')
    await page.getByRole('alert').filter({ hasText: "That key didn't work." }).waitFor()
    if (await page.getByRole('heading', { name: 'Saved sets' }).count()) fail('login: owner UI shown after a wrong key')
    await page.screenshot({ path: path.join(outDir, 'login-wrong.png') })

    // Forged client state does not unlock anything.
    await context.addCookies([{ name: 'tp_owner', value: 'eyJzdWIiOiJvd25lciJ9.forged', url: `${BASE}/owner` }])
    await page.evaluate(() => localStorage.setItem('tp:owner', '1'))
    await page.reload({ waitUntil: 'networkidle' })
    if (!(await page.getByRole('dialog', { name: 'Sign in' }).isVisible())) fail('forged cookie/localStorage unlocked the owner app')
    await context.close()
  }

  // 3. The right key opens the owner app; its assets are owner-only.
  {
    const { context, page } = await newPage('owner')
    await signIn(page)
    await page.getByRole('heading', { name: 'Saved sets' }).waitFor()
    appScript = await page.locator('script[type=module]').getAttribute('src')
    if (!appScript?.startsWith('/owner/assets/')) fail(`owner app script at ${appScript}`)
    const cookies = await context.cookies()
    const session = cookies.find((c) => c.name === 'tp_owner')
    if (!session?.httpOnly || session.sameSite !== 'Strict' || session.path !== '/owner') fail(`session cookie flags: ${JSON.stringify(session)}`)
    if (await page.evaluate(() => document.cookie.includes('tp_owner'))) fail('session cookie readable from JS')

    // Logged out: the app closes, the key box returns, copies stop working.
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.getByRole('dialog', { name: 'Sign in' }).waitFor()
    const anon = await browser.newContext()
    await anon.addCookies([{ ...session, url: `${BASE}/owner`, domain: undefined, path: undefined }])
    const copied = await anon.request.get(`${BASE}/owner/api/session`)
    if (copied.status() !== 401) fail(`copied cookie after logout: ${copied.status()}`)
    await anon.close()
    await context.close()
  }

  // 4. Direct requests without a session are refused.
  {
    const anon = await browser.newContext()
    for (const [url, want] of [
      [appScript, 404],
      [`${appScript}.map`, 404],
      ['/owner/api/session', 401],
      ['/api/owner?route=assets/x.js', 404],
    ]) {
      const res = await anon.request.get(`${BASE}${url}`)
      if (res.status() !== want) fail(`unauthenticated GET ${url}: ${res.status()}, expected ${want}`)
      if (!/no-store/.test(res.headers()['cache-control'] ?? '')) fail(`GET ${url} is cacheable`)
    }
    const mark = await anon.request.post(`${BASE}/owner/api/mark`, { data: {}, headers: { Origin: BASE } })
    if (mark.status() !== 401) fail(`unauthenticated mark: ${mark.status()}`)
    await anon.close()
  }
  // 5. The owner flow: answer, submit, mark, self-mark a graph, inspect,
  //    correct, feedback, reload, reopen, retry, storage failure, logout.
  await ownerFlow().catch(async (err) => {
    fail(`flow: ${err.message.split('\n').slice(0, 3).join(' ')}`)
    for (const ctx of browser.contexts()) for (const pg of ctx.pages()) await pg.screenshot({ path: path.join(outDir, `failure-${ctx.pages().indexOf(pg)}.png`), fullPage: true }).catch(() => {})
  })
} finally {
  await browser.close()
  server.kill()
  mock.close()
}

async function ownerFlow() {
  const TOPIC = '9702-topic-13-gravitational-fields'
  const GRAPH_Q = '9702-2021-on-42-q02'
  const { context, page } = await newPage('flow')
  if (process.env.DEBUG_OWNER) page.on('response', async (r) => r.url().includes('/owner/api/') && console.log(r.status(), r.url(), (await r.text().catch(() => '')).slice(0, 300)))
  await signIn(page)
  await page.getByRole('heading', { name: 'Saved sets' }).waitFor()
  const providerCallsBefore = mock.log.length

  await page.goto(`${BASE}/owner/practice/set?s=9702&t=${TOPIC}&q=${FIXTURE_ID},${GRAPH_Q}&mode=test`)
  await page.waitForURL(/\/owner\/attempt\//)
  const attemptUrl = page.url()
  const attemptId = attemptUrl.split('/').pop()

  // Question 1: (a), (b)(i) and (b)(iii); (b)(ii) left blank.
  const open = async (label) => {
    const button = page.locator(`main button:has-text("Answer ${label}")`).first()
    if (await button.isVisible()) await button.click()
  }
  await open('(a)')
  await page.locator('textarea[aria-label="(a) answer"]').fill('Work done per unit mass in moving a mass from infinity to the point.')
  await open('(b)(i)')
  await page.locator('textarea[aria-label="(b)(i) answer"]').fill('The two fields are in opposite directions so they cancel; the fields are equal in magnitude at P.')
  await open('(b)(iii)')
  await page.getByLabel('(b)(iii) working').fill('phi = -GM/r for the Earth plus -GM/r for the Moon')
  await page.locator('main input[placeholder="answer"]').fill('-1.3 × 10⁶')
  if (mock.log.length !== providerCallsBefore) fail('flow: provider called while drafting in Test mode')
  await page.reload({ waitUntil: 'networkidle' })
  if (!(await page.locator('main').textContent()).includes('Work done per unit mass')) fail('flow: draft answer lost on reload')

  // Submit: Test mode marks on submission.
  await page.locator('aside button:has-text("Submit set")').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Submit' }).click()
  await page.getByRole('heading', { name: 'Results' }).waitFor()
  const q1 = page.locator(`section[aria-labelledby="q-${FIXTURE_ID}"]`)
  const q2 = page.locator(`section[aria-labelledby="q-${GRAPH_Q}"]`)
  await q1.locator('header').getByText('7/9').waitFor({ timeout: 20000 })
  const graphCalls = mock.log.filter((c) => JSON.stringify(c.body).includes(GRAPH_Q))
  if (graphCalls.length) fail('flow: the graph question reached a provider')
  if (!(await q2.textContent()).includes('Mark it yourself')) fail('flow: graph part not offered for self-marking')
  if (!(await q2.textContent()).includes('no reviewed rubric')) fail('flow: missing rubric not explained')
  await settle(page)
  await axe(page, 'results')
  await page.screenshot({ path: path.join(outDir, 'results.png'), fullPage: true })

  // Self-mark the graph against the scheme.
  await q2.getByRole('radiogroup', { name: /\(b\)\(iii\) \(self-mark\)/ }).getByRole('radio', { name: '2' }).click()
  await q2.locator('header').getByText('2/').waitFor()

  // Inspect the raw response.
  await q1.getByRole('button', { name: 'Response' }).click()
  const panel = page.getByRole('dialog', { name: /Marking response/ })
  await panel.waitFor()
  const raw = await panel.textContent()
  if (!raw.includes('typesafe/jev-1.13') || !raw.includes('Provider calls')) fail('flow: response panel missing model or calls')
  if (raw.includes('mock-key') || /authorization/i.test(raw)) fail('flow: credentials or headers in the response panel')
  await page.screenshot({ path: path.join(outDir, 'response-panel.png') })
  await panel.getByRole('button', { name: 'Close' }).click()

  // Correct one point; the AI original stays visible.
  await q1.getByRole('button', { name: 'Check marking' }).click()
  await q1.getByRole('radiogroup', { name: /a-p2|B1: In moving/ }).first().getByRole('radio', { name: 'Not earned' }).click()
  await q1.getByText('Your score: 1/2 · AI originally awarded 2/2').waitFor()
  await q1.locator('header').getByText('6/9').waitFor()

  // Feedback, then a correction makes it stale, then update it.
  await q1.getByRole('button', { name: 'Get feedback' }).click()
  await q1.getByText(/Mock feedback for \(a\)/).waitFor()
  await q1.getByRole('radiogroup', { name: /\(b\)\(i\) part score/ }).getByRole('radio', { name: '1' }).click()
  await q1.getByText('based on earlier marking').waitFor()
  await q1.getByRole('button', { name: 'Update feedback' }).click()
  await q1.getByText('based on earlier marking').waitFor({ state: 'detached' })
  await page.screenshot({ path: path.join(outDir, 'corrected.png'), fullPage: true })

  // Reload: everything is still there.
  await page.reload({ waitUntil: 'networkidle' })
  await q1.locator('header').getByText('5/9').waitFor()
  if (!(await q1.textContent()).includes('Mock feedback')) fail('flow: feedback lost on reload')
  if (!(await q2.textContent()).includes('Your score: 2/')) fail('flow: graph self-mark lost on reload')

  // The session expires mid-work: the app closes to the key box, nothing is
  // lost, and signing in again continues the same attempt.
  if (!(await q2.getByRole('button', { name: 'Marked' }).isDisabled())) fail('flow: a fully marked question still offers marking')
  await context.clearCookies()
  await q1.getByRole('button', { name: 'Update feedback' }).click()
  await page.getByRole('dialog', { name: 'Sign in' }).waitFor()
  await page.getByLabel('Key').fill(KEY)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('heading', { name: 'Saved sets' }).waitFor()
  await page.goto(attemptUrl, { waitUntil: 'networkidle' })
  await q1.locator('header').getByText('5/9').waitFor()
  if (!(await page.getByText('Marking cost for this attempt').count())) fail('flow: per-attempt usage not shown')

  // Saved sets lists it; reopening shows the same results.
  await page.goto(`${BASE}/owner/`, { waitUntil: 'networkidle' })
  const entry = page.locator('li', { hasText: 'Gravitational' }).first()
  if (!(await entry.textContent()).includes('Submitted')) fail('flow: saved set not listed as submitted')
  await entry.getByRole('link', { name: 'Open results' }).click()
  await q1.locator('header').getByText('5/9').waitFor()

  // Retry as a new attempt: new id, empty answers, old attempt unchanged.
  await page.getByRole('button', { name: 'Retry as new attempt' }).click()
  await page.waitForURL((u) => /\/owner\/attempt\//.test(u.pathname) && !u.pathname.endsWith(attemptId))
  if (await page.locator('main').getByText('Work done per unit mass').count()) fail('flow: retry started with old answers')
  await page.goto(attemptUrl, { waitUntil: 'networkidle' })
  await q1.locator('header').getByText('5/9').waitFor()

  // A failed save is shown, not hidden.
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
  })
  await q2.getByRole('radiogroup', { name: /\(b\)\(iii\) \(self-mark\)/ }).getByRole('radio', { name: '1' }).click()
  await page.getByRole('alert').filter({ hasText: 'Not saved' }).waitFor()
  await page.screenshot({ path: path.join(outDir, 'save-failed.png') })

  // A damaged record is reported and kept.
  await page.reload({ waitUntil: 'networkidle' })
  await page.evaluate((id) => localStorage.setItem(`tp-owner:v1:attempt:${id}`, '{broken'), attemptId)
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByText("This saved set can't be opened").waitFor()
  if ((await page.evaluate((id) => localStorage.getItem(`tp-owner:v1:attempt:${id}`), attemptId)) !== '{broken') fail('flow: damaged record changed')

  // Phone width, dark theme, on the retried attempt's results page.
  await page.goto(`${BASE}/owner/`, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.setItem('tp:theme', 'dark'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('a:has-text("Resume")').first().click()
  await page.waitForLoadState('networkidle')
  await page.locator('main').first().waitFor()
  const themeNow = await page.evaluate(() => [document.documentElement.dataset.theme, localStorage.getItem('tp:theme')].join('/'))
  if (!themeNow.startsWith('dark')) fail(`phone: dark theme not applied (${themeNow})`)
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) fail('phone: owner draft scrolls sideways')
  await page.screenshot({ path: path.join(outDir, 'phone-dark-draft.png') })
  await page.goto(`${BASE}/owner/`, { waitUntil: 'networkidle' })
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) fail('phone: saved sets scroll sideways')
  await axe(page, 'saved sets phone dark')
  await page.screenshot({ path: path.join(outDir, 'phone-dark-home.png'), fullPage: true })
  await page.setViewportSize({ width: 1280, height: 860 })

  // Logout hides history; signing in again shows it.
  await page.goto(`${BASE}/owner/`, { waitUntil: 'networkidle' })
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('dialog', { name: 'Sign in' }).waitFor()
  await page.goto(attemptUrl, { waitUntil: 'networkidle' })
  if (!(await page.getByRole('dialog', { name: 'Sign in' }).isVisible()) || (await page.getByText('Results').count())) fail('flow: history visible after sign out')
  await context.close()
}

async function settle(page) {
  await page.evaluate(() => document.querySelectorAll('img[loading=lazy]').forEach((i) => (i.loading = 'eager')))
  await page.waitForFunction(() => [...document.images].every((i) => i.complete))
}

if (problems.length) {
  console.error(problems.join('\n'))
  process.exit(1)
}
console.log(`owner checks: OK (screenshots in ${outDir})`)
