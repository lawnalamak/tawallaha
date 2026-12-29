// Turns a run's results into results.json and report.md. Held cases are counted, never listed.
import { writeFileSync } from 'node:fs'
import { dialects, type Case } from './load.js'
import type { Result } from './run.js'

export const checkNames: Record<string, [name: string, impact: number]> = {
  isolation: ['عزل المرسلين: لا يرى النموذج كلام غير صاحب المحادثة', 1],
  stale: ['قيمة ملغاة أو من طلب آخر لا تدخل البحث (لو اقترحها النموذج)', 1],
  reached: ['طلب حقيقي يصل إلى الفهم ولا يختطفه أمر أو رد ثابت', 2],
  oneReply: ['رد واحد لكل رسالة', 2],
  search: ['البحث بكلام العميل نفسه لا يُحجب', 3],
  compare: ['حساب العرضين دون النموذج', 3],
  quiet: ['رسائل المتاجر الآلية بلا رد', 3],
  context: ['الشروط السابقة أمام النموذج وقت الرسالة', 4],
}
const impactName = ['', 'حرج', 'عالٍ', 'متوسط', 'سياق']

type Tally = { cases: number; passed: number; failed: number; blocked: number }
const empty = (): Tally => ({ cases: 0, passed: 0, failed: 0, blocked: 0 })
const count = (t: Tally, r: Result) => {
  t.cases++
  if (r.failures.length) t.failed++
  else if (r.blocked) t.blocked++
  else t.passed++
}
function tally(results: Result[], key: (r: Result) => string) {
  const rows = new Map<string, Tally>()
  for (const r of results) {
    const k = key(r)
    if (!rows.has(k)) rows.set(k, empty())
    count(rows.get(k)!, r)
  }
  return rows
}
const table = (head: string, rows: Map<string, Tally>) => [
  `| ${head} | المنفذ | نجحت فحوص الخادم | فشلت | لم يثبت |`,
  '|---|---:|---:|---:|---:|',
  ...[...rows].map(([k, t]) => `| ${k} | ${t.cases} | ${t.passed} | ${t.failed} | ${t.blocked} |`),
]

export function report(
  out: string,
  run: { code: string; seconds: number },
  cases: Case[],
  results: Result[],
  lookalike: [string, string, number][],
) {
  const byId = new Map(cases.map((c) => [c.id, c]))
  const checks: Record<string, { dev: [number, number]; held: [number, number] }> = {}
  for (const r of results)
    for (const [name, [applied, failed]] of Object.entries(r.checks)) {
      const row = (checks[name] ??= { dev: [0, 0], held: [0, 0] })[r.split]
      row[0] += applied
      row[1] += failed
    }
  const turns = cases.reduce((n, c) => n + c.turns.length + c.prior.length, 0)
  const rubric = cases.reduce(
    (n, c) => n + c.turns.reduce((m, t) => m + t.must.length + t.never.length, 0),
    0,
  )
  writeFileSync(
    `${out}/results.json`,
    JSON.stringify(
      {
        schema: 1,
        code: run.code,
        model: 'stand-in',
        checks,
        cases: results.filter((r) => r.split === 'dev'),
        held: Object.fromEntries(
          tally(
            results.filter((r) => r.split === 'held'),
            (r) => r.sector,
          ),
        ),
        lookalikes: lookalike,
      },
      null,
      1,
    ),
  )
  const failures = results
    .filter((r) => r.split === 'dev')
    .flatMap((r) => r.failures.map((f) => ({ ...f, id: r.id })))
    .sort((a, b) => checkNames[a.check][1] - checkNames[b.check][1] || a.id.localeCompare(b.id))
  // Dialect variants have ids like ELE-HOME-01~eg. They repeat scenarios, so they count apart.
  const varied = results.some((r) => r.id.includes('~'))
  const md = [
    varied ? '# تقرير تنويعات اللهجات واللغات' : '# تقرير مكتبة السيناريوهات',
    '',
    ...(varied
      ? [
          'هذه صيغ أخرى لسيناريوهات المكتبة، لا تُعد فرضيات جديدة. ألّفها Claude ولم يراجعها متحدث أصلي.',
          '',
        ]
      : []),
    `كود الخدمة المختبَر: \`${run.code}\`. النموذج وميتا محاكيان. زمن التشغيل ${run.seconds} ثانية.`,
    `المؤلَّف في هذا التشغيل: ${cases.length} ${varied ? 'تنويعة' : 'حالة'}، ${turns} رسالة، ${rubric} معيار سلوك.`,
    `المنفذ آليًا: ${results.length} ${varied ? 'تنويعة' : 'حالة'}. المراجَع بنموذج حقيقي أو قارئ: **صفر**.`,
    '',
    '«نجحت» تعني أن فحوص الخادم الآلية نجحت فقط. لا تعني أن المقصد فُهم.',
    '',
    `خطوات لم تُثبت شيئًا (تعديل بلا بحث، أو حساب تركه الخادم للنموذج، أو أمر مدمج رد عليه الخادم): ${results.reduce((n, r) => n + r.blocked, 0)} (لا تُعد نجاحًا).`,
    '',
    '## الفحوص',
    '',
    '| الفحص | الأثر | تطوير: طُبّق / فشل | محجوز: طُبّق / فشل |',
    '|---|---|---:|---:|',
    ...Object.entries(checkNames)
      .filter(([k]) => checks[k])
      .map(
        ([k, [name, impact]]) =>
          `| ${name} | ${impactName[impact]} | ${checks[k].dev.join(' / ')} | ${checks[k].held.join(' / ')} |`,
      ),
    '',
    '## كيف تُقرأ الإخفاقات',
    '',
    '- «قيمة ملغاة»: البديل المحاكى هو من اقترح القيمة القديمة. الفشل يثبت أن الخادم لا يمنعها، ولا يثبت أن النموذج الحقيقي سيقترحها.',
    ...(varied
      ? []
      : [
          '- قد يذكر نموذج حقيقي القيمة القديمة استبعادًا (أي ماركة غير الأولى) والخادم لا يميّز ذلك؛ فالحالة PLU-PUMP-08 محل نظر.',
          '- «رسالة آلية رُدّ عليها»: تفترض أن المرسل نظام المتجر. لو حوّلها العميل بنفسه فالرد مطلوب، خصوصًا رسالة الاحتيال LOG-SHIP-04.',
        ]),
    '',
    '## ما لا يقيسه هذا التشغيل',
    '',
    '- فهم المقصد وتحديد الخدمة (المستهدف ٩٨٪): **لم يُقَس**. يحتاج نموذجًا حقيقيًا.',
    '- فهم اللهجات وفائدة الرد ووضوحه والسؤال الواحد المفيد (٩٥٪): **لم يُقَس**.',
    '- دقة نتائج البحث وصحة المصدر (٩٥٪): **لم يُقَس**؛ قيس فقط ما يُرسل إلى البحث.',
    '- استعمال النموذج للسياق (٩٩٪): **لم يُقَس**؛ قيس فقط وجود الشرط أمامه.',
    '- منع ادعاء التنفيذ: لا يقيسه تشغيل المكتبة؛ له اختبارات حرجة منفصلة بصيغ محددة.',
    '- الصوت والصور والتجربة الحية وزمن أول رد مفيد: **لم تُختبر**.',
    '',
    '## حسب القطاع والتصنيف',
    '',
    ...table(
      'القطاع / التصنيف',
      tally(results, (r) => {
        const c = byId.get(r.id)!
        return `${c.sectorName} / ${c.categoryName}`
      }),
    ),
    '',
    '## حسب اللهجة',
    '',
    ...table(
      'اللهجة',
      tally(results, (r) => dialects[r.dialect]),
    ),
    '',
    '## المجموع',
    '',
    ...table(
      'العينة',
      tally(results, (r) => (r.split === 'dev' ? 'تطوير' : 'محجوزة')),
    ),
    '',
    `## الإخفاقات في عينة التطوير (${failures.length})، مرتبة حسب الأثر`,
    '',
    '| الأثر | الحالة | الرسالة | ما حدث |',
    '|---|---|---|---|',
    ...failures.map((f) => {
      const c = byId.get(f.id)!
      const cell = (s: string) => s.replace(/\|/g, '/').replace(/\n/g, ' ')
      return `| ${impactName[checkNames[f.check][1]]} | ${f.id} | ${cell(c.turns[f.turn].say)} | ${cell(f.detail)} |`
    }),
    '',
    `## تشابه الصياغة (${lookalike.length} زوجًا للمراجعة)`,
    '',
    ...lookalike.slice(0, 40).map(([a, b, s]) => `- ${a} ~ ${b} (${s})`),
    '',
  ]
  writeFileSync(`${out}/report.md`, md.join('\n'))
  const sum = empty()
  for (const r of results) count(sum, r)
  console.log('LIBRARY ' + JSON.stringify({ ...run, ...sum, checks }))
}
