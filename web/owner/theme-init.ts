// Owner pages allow no inline scripts (CSP), so the theme is applied here,
// first thing in the entry module, from the same keys as the public app.
import { readStorage } from '../src/lib/storage'

const theme = readStorage('tp:theme') ?? 'system'
const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
document.documentElement.dataset.theme = dark ? 'dark' : theme === 'warm' ? 'warm' : 'light'
document.documentElement.dataset.paper = dark && readStorage('tp:dark-paper') === '1' ? 'dark' : 'light'
