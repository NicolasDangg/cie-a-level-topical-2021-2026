// Run with: node web/scripts/check-defaults.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

function boot(file, saved = {}, search = '', blocked = false) {
  const html = readFileSync(new URL(file, import.meta.url), 'utf8')
  const state = {
    URLSearchParams,
    localStorage: {
      getItem(key) { if (blocked) throw Error('Storage blocked'); return saved[key] ?? null },
      setItem(key, value) { if (blocked) throw Error('Storage blocked'); saved[key] = value },
    },
    location: { search, replace(url) { state.redirect = url } },
    document: { documentElement: { dataset: {} } },
    window: { matchMedia: () => ({ matches: true }) },
  }
  runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], state)
  return state
}

for (const blocked of [false, true]) {
  assert.equal(boot('../../index.html', {}, '', blocked).redirect, '/app/')
  assert.equal(boot('../../index.html', {}, '?view=classic', blocked).redirect, undefined)
  assert.equal(boot('../index.html', {}, '', blocked).document.documentElement.dataset.theme, 'light')
}
assert.equal(boot('../../index.html', { 'tp:view': 'classic' }).redirect, undefined)
assert.equal(boot('../../index.html', { 'tp:view': 'app' }).redirect, '/app/')
for (const theme of ['light', 'warm', 'dark', 'system', 'invalid']) {
  const state = boot('../index.html', { 'tp:theme': theme, 'tp:dark-paper': '1' })
  const expected = theme === 'dark' || theme === 'system' ? 'dark' : 'light'
  assert.equal(state.document.documentElement.dataset.theme, theme === 'warm' ? 'warm' : expected)
  assert.equal(state.document.documentElement.dataset.paper, expected)
}
console.log('Default view and pre-paint theme checks passed')
