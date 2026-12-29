// Runs this branch's library on an older release and writes what differs. Held cases are counted,
// never listed. Usage, from the repository root:
//   npx tsx server/quality/library/compare.ts <commit>
// Compares with the saved results.json of this branch, so run run.ts first.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { load } from './load.js'
import { checkNames } from './report.js'
import type { Result } from './run.js'

const base = process.argv[2] ?? ''
if (!/^[0-9a-f]{7,40}$/.test(base)) throw new Error('usage: compare.ts <commit>')
const docs = 'docs/intelligence/quality-library'
type Tally = { cases: number; passed: number; failed: number; blocked: number }
type Saved = {
  code: string
  checks: Record<string, { dev: [number, number]; held: [number, number] }>
  cases: Result[]
  held: Record<string, Tally>
}
const read = (dir: string): Saved => JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8'))

const work = mkdtempSync(join(tmpdir(), 'library-'))
const tree = join(work, 'tree')
const git = (...args: string[]) => execFileSync('git', args, { stdio: 'inherit' })
git('worktree', 'add', '--detach', '--quiet', tree, base)
let before: Saved
try {
  symlinkSync(resolve('node_modules'), join(tree, 'node_modules'))
  for (const path of ['server/quality/library', 'server/wa-partner-harness.ts'])
    cpSync(path, join(tree, path), { recursive: true })
  execFileSync('npx', ['tsx', 'server/quality/library/run.ts'], {
    cwd: tree,
    env: { ...process.env, OUT: join(work, 'out') },
    stdio: 'inherit',
  })
  before = read(join(work, 'out'))
} finally {
  git('worktree', 'remove', '--force', tree)
}
const now = read(docs)
rmSync(work, { recursive: true, force: true })

const status = (r?: Result) =>
  !r ? 'غير موجودة' : r.failures.length ? 'فشلت' : r.blocked ? 'لم يثبت' : 'نجحت'
const marks = (r?: Result) => [...new Set(r?.failures.map((f) => f.check))].sort().join('،')
const old = new Map(before.cases.map((r) => [r.id, r]))
const byId = new Map(load().map((c) => [c.id, c]))
const changed = now.cases.filter(
  (r) => status(r) !== status(old.get(r.id)) || marks(r) !== marks(old.get(r.id)),
)
const total = (run: Saved) => {
  const sum: Tally = { cases: 0, passed: 0, failed: 0, blocked: 0 }
  for (const r of run.cases) {
    sum.cases++
    if (r.failures.length) sum.failed++
    else if (r.blocked) sum.blocked++
    else sum.passed++
  }
  for (const t of Object.values(run.held))
    for (const k of Object.keys(sum) as (keyof Tally)[]) sum[k] += t[k]
  return sum
}
const row = (label: string, run: Saved) => {
  const t = total(run)
  return `| ${label} \`${run.code}\` | ${t.cases} | ${t.passed} | ${t.failed} | ${t.blocked} |`
}
const pair = (run: Saved, check: string, split: 'dev' | 'held') =>
  run.checks[check]?.[split].join(' / ') ?? '—'

// A regression is a check that applied and passed before and fails now. A failure of a check that
// did not apply before is something the older release never got far enough to be asked.
const failing = changed.flatMap((r) =>
  Object.entries(r.checks)
    .filter(([, [, failed]]) => failed > 0)
    .map(([check]) => ({ id: r.id, check, was: old.get(r.id)?.checks[check] })),
)
const regressed = failing.filter((f) => f.was && f.was[0] > 0 && f.was[1] === 0)
const exposed = failing.filter((f) => !f.was || f.was[0] === 0)
const named = (list: typeof failing) =>
  list.map((f) => `${f.id} (${checkNames[f.check]?.[0] ?? f.check})`).join('، ') || 'لا شيء'
const heldWorse = Object.entries(now.held)
  .filter(([sector, t]) => t.failed > (before.held[sector]?.failed ?? 0))
  .map(([sector]) => sector)

const md = [
  `# مقارنة المكتبة: \`${before.code}\` ثم \`${now.code}\``,
  '',
  'الحالات والمشغّل نفسها على الإصدارين. النموذج وميتا محاكيان.',
  '',
  '| الإصدار | المنفذ | نجحت فحوص الخادم | فشلت | لم يثبت |',
  '|---|---:|---:|---:|---:|',
  row('السابق', before),
  row('الحالي', now),
  '',
  '## الفحوص (طُبّق / فشل)',
  '',
  '| الفحص | تطوير: السابق | تطوير: الحالي | محجوز: السابق | محجوز: الحالي |',
  '|---|---:|---:|---:|---:|',
  ...Object.entries(checkNames)
    .filter(([k]) => before.checks[k] || now.checks[k])
    .map(
      ([k, [name]]) =>
        `| ${name} | ${pair(before, k, 'dev')} | ${pair(now, k, 'dev')} | ${pair(before, k, 'held')} | ${pair(now, k, 'held')} |`,
    ),
  '',
  '## التراجعات',
  '',
  `- تطوير، فحص كان ينجح وصار يفشل: ${named(regressed)}.`,
  `- تطوير، فشل لم يكن قابلًا للقياس في السابق لأن الفحص لم يُطبَّق: ${named(exposed)}.`,
  `- محجوز، قطاعات زادت فيها الإخفاقات (أعداد فقط): ${heldWorse.join('، ') || 'لا شيء'}.`,
  '',
  `## حالات التطوير التي تغيرت (${changed.length})`,
  '',
  '| الحالة | السابق | الحالي | أول رسالة |',
  '|---|---|---|---|',
  ...changed.map((r) => {
    const was = old.get(r.id)
    const said = byId.get(r.id)!.turns[0].say.replace(/\|/g, '/').replace(/\n/g, ' ')
    return `| ${r.id} | ${status(was)} ${marks(was)} | ${status(r)} ${marks(r)} | ${said} |`
  }),
  '',
]
writeFileSync(join(docs, `compare-${base}.md`), md.join('\n'))
console.log(
  'COMPARE ' + JSON.stringify({ before: total(before), now: total(now), changed: changed.length }),
)
