// Prints the unit test coverage as a Markdown table for the job summary of the CI.
// It reads `coverage/coverage-summary.json`, which `npm run test:coverage` writes.
import { readFileSync } from 'node:fs'

interface Metric {
  covered: number
  total: number
  pct: number
}
type Summary = Record<'lines' | 'statements' | 'functions' | 'branches', Metric>

const file = process.argv[2] ?? 'coverage/coverage-summary.json'
const total = (JSON.parse(readFileSync(file, 'utf8')) as { total: Summary }).total

console.log('### Unit test coverage')
console.log()
console.log('| Measure | Covered | Total | Percent |')
console.log('| --- | ---: | ---: | ---: |')
for (const key of ['lines', 'statements', 'functions', 'branches'] as const) {
  const m = total[key]
  console.log(`| ${key} | ${m.covered} | ${m.total} | ${m.pct}% |`)
}
