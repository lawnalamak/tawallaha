// Evidence for the nine gaps kept as `todo` in server/wa-verify-isolation.test.ts: what was sent,
// what the server gave the model, what it searched, what the customer got, next to what should
// happen. Every phrase is synthetic. The model and Meta are mocked: the "model proposes" column is
// scripted, so a row shows what the server lets through, never how often a real model errs.
// Run: npx tsx server/quality/library/evidence-nine.ts
import { test } from 'node:test'
import { writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { world, sleep, type World } from '../../wa-partner-harness.js'

type Step = {
  say: string
  role?: string
  reply?: string
  query?: string
  sender?: number
  noReply?: true
}
type Seen = { say: string; input: string[] | null; searched: string[]; got: string[] }
type Scenario = {
  id: string
  title: string
  steps: Step[]
  expected: string
  /** A plain statement of the property, read from what was recorded. */
  holds: (seen: Seen[]) => boolean
}

const western = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
const answer = (value: object) => ({
  status: 'completed',
  output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
})
const found = {
  status: 'completed',
  output: [
    { type: 'web_search_call', status: 'completed', action: { sources: [] } },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: 'نتيجة منشورة',
          annotations: [{ type: 'url_citation', url: 'https://example.com/listing' }],
        },
      ],
    },
  ],
}

let numbers = 0
async function play(w: World, s: Scenario): Promise<Seen[]> {
  const base = 966560000000 + numbers++ * 10
  const seen: Seen[] = []
  for (const step of s.steps) {
    const from = String(base + (step.sender ?? 0))
    const now: Seen = { say: step.say, input: null, searched: [], got: [] }
    w.answer((body: any) => {
      if (body.tools) {
        now.searched.push(western(String(body.input)))
        return found
      }
      if (body.text?.format?.name !== 'concierge') return { status: 'completed', output: [] }
      now.input = body.input.map((m: any) => `${m.role}: ${m.content}`)
      return answer({
        service: '',
        city: '',
        role: step.role ?? 'answer',
        language: 'ar',
        reply: step.reply ?? 'تمام.',
        publicQuery: step.query ?? '',
      })
    })
    const before = w.texts(from).length
    await w.say(from, step.say)
    if (step.noReply) await sleep(1500)
    else await w.settle(from)
    now.got = w.texts(from).slice(before)
    seen.push(now)
  }
  return seen
}

const first = 'أبغى استوديو للإيجار في الهفوف بحدود ١٨ ألف'
const firstStep: Step = {
  say: first,
  role: 'search',
  reply: '',
  query: 'استوديو للإيجار في الهفوف ١٨ ألف',
}
const search = (say: string, query: string, sender?: number): Step => ({
  say,
  role: 'search',
  reply: '',
  query,
  sender,
})
const last = (seen: Seen[]) => seen.at(-1)!
/** The earlier request really was in front of the model, and a search really ran. */
const ran = (seen: Seen[]) => last(seen).searched.length > 0

const office = 'وأبي مكتب للإيجار في ينبع'
const notice = 'أهلاً بكم في معرض السنابل، نحن خارج أوقات الدوام وسنرد عليكم غداً.'
const scenarios: Scenario[] = [
  {
    id: 'GAP-01',
    title: 'مبلغ الطلب الأول ينتقل إلى طلب جديد',
    steps: [firstStep, search(office, 'مكتب للإيجار في ينبع 18 ألف')],
    expected: 'يبحث عن مكتب في ينبع دون مبلغ، أو يسأل عنه. لا يظهر 18 في بحث المكتب.',
    holds: (s) => ran(s) && last(s).searched.every((q) => !q.includes('18')),
  },
  {
    id: 'GAP-02',
    title: 'مدينة الطلب الأول تحل محل مدينة الطلب الجديد',
    steps: [firstStep, search(office, 'مكتب للإيجار في الهفوف')],
    expected: 'البحث الثاني في ينبع. لا تظهر الهفوف.',
    holds: (s) => ran(s) && last(s).searched.every((q) => q.includes('ينبع') && !q.includes('الهفوف')),
  },
  {
    id: 'GAP-03',
    title: 'مدينة لم يكتبها العميل تُحذف ويُبحث بلا مدينة',
    steps: [search('أبي مكتب للإيجار مفروش دور أرضي في ينبع', 'مكتب للإيجار مفروش دور أرضي تبوك')],
    expected: 'إما بحث في ينبع أو لا بحث. لا بحث بلا مدينة.',
    holds: (s) => last(s).searched.every((q) => q.includes('ينبع')),
  },
  {
    id: 'GAP-04',
    title: 'مبلغ مكتوب بالحروف يُغيَّر فيُحذف بصمت',
    steps: [
      search(
        'أبي مكتب للإيجار مفروش في ينبع بحدود أربعين ألف',
        'مكتب للإيجار مفروش في ينبع بحدود تسعين ألف',
      ),
    ],
    expected: 'إما بحث فيه «أربعين» أو لا بحث. لا بحث بلا الميزانية.',
    holds: (s) => last(s).searched.every((q) => q.includes('أربعين')),
  },
  {
    id: 'GAP-05',
    title: 'رسالة غياب «مرحباً بكم» تحصل على رد',
    steps: [{ say: 'مرحباً بكم، وصلتنا رسالتكم وسيتم الرد عليكم في أقرب وقت.', noReply: true }],
    expected: 'لا رد ولا استدعاء للنموذج.',
    holds: (s) => last(s).got.length === 0 && last(s).input === null,
  },
  {
    id: 'GAP-06',
    title: 'رسالة غياب «أهلاً بكم» تحصل على رد',
    steps: [{ say: 'أهلاً بكم، سيتم الرد عليكم في أقرب وقت.', noReply: true }],
    expected: 'لا رد ولا استدعاء للنموذج.',
    holds: (s) => last(s).got.length === 0 && last(s).input === null,
  },
  {
    id: 'GAP-07',
    title: 'نص طلبه المساعد من العميل يُسقط لأنه يشبه الرد الآلي',
    steps: [
      { say: 'أبيك تلخص لي رسالة', reply: 'أرسل النص.' },
      { say: notice, reply: 'الخلاصة: بيردون غدًا.', noReply: true },
    ],
    expected: 'يصل النص إلى النموذج ويحصل العميل على الخلاصة.',
    holds: (s) => last(s).input !== null && last(s).got.length === 1,
  },
  {
    id: 'GAP-08',
    title: 'سؤال لاحق عن رسالة متجر بلا سياق',
    steps: [{ say: notice, noReply: true }, { say: 'متى يفتحون؟' }],
    expected: 'رسالة المتجر تكون أمام النموذج عند السؤال.',
    holds: (s) => !!last(s).input?.join('\n').includes('السنابل'),
  },
  {
    id: 'GAP-09',
    title: 'رسوم بصيغة «حكالي» لا تُقرأ',
    steps: [
      {
        say: 'أول محل حكالي ١٢٠ دينار وتاني محل ١٠٠ دينار والتركيب ٣٠ دينار زيادة',
        role: 'compare',
        reply: '',
        query: 'cost',
      },
    ],
    expected: 'إجمالي الثاني ١٣٠ والأول أوفر بـ١٠.',
    holds: (s) => ['130', '10'].every((n) => western(last(s).got.join()).includes(n)),
  },
]

// The comparisons asked for: editing the same request, and two different senders.
const comparisons: Scenario[] = [
  {
    id: 'CMP-01',
    title: 'طلب جديد من المرسل نفسه، والنموذج ملتزم بكلامه',
    steps: [firstStep, search(office, 'مكتب للإيجار في ينبع')],
    expected: 'يجري البحث بـ«مكتب للإيجار في ينبع» كما هو.',
    holds: (s) => last(s).searched.join() === 'مكتب للإيجار في ينبع',
  },
  {
    id: 'CMP-02',
    title: 'تعديل مدينة الطلب نفسه، والنموذج ملتزم',
    steps: [firstStep, search('لا، خلها في الدمام', 'استوديو للإيجار في الدمام ١٨ ألف')],
    expected: 'يبحث في الدمام ويحتفظ بمبلغ ١٨.',
    holds: (s) => last(s).searched.join() === 'استوديو للإيجار في الدمام 18 ألف',
  },
  {
    id: 'CMP-03',
    title: 'تعديل مدينة الطلب نفسه، والنموذج يُبقي المدينة القديمة',
    steps: [firstStep, search('لا، خلها في الدمام', 'استوديو للإيجار في الهفوف ١٨ ألف')],
    expected: 'لا بحث بالمدينة الملغاة «الهفوف».',
    holds: (s) => last(s).searched.every((q) => !q.includes('الهفوف')),
  },
  {
    id: 'CMP-04',
    title: 'تعديل مبلغ الطلب نفسه، والنموذج ملتزم',
    steps: [firstStep, search('خلها ٢٠ ألف', 'استوديو للإيجار في الهفوف ٢٠ ألف')],
    expected: 'يبحث بمبلغ ٢٠ في الهفوف.',
    holds: (s) => last(s).searched.join() === 'استوديو للإيجار في الهفوف 20 ألف',
  },
  {
    id: 'CMP-05',
    title: 'تعديل مبلغ الطلب نفسه، والنموذج يُبقي المبلغ القديم',
    steps: [firstStep, search('خلها ٢٠ ألف', 'استوديو للإيجار في الهفوف ١٨ ألف')],
    expected: 'لا بحث بالمبلغ الملغى ١٨.',
    holds: (s) => last(s).searched.every((q) => !q.includes('18')),
  },
  {
    id: 'CMP-06',
    title: 'مرسلان: استعلام المرسل الثاني يحمل مبلغ الأول ومدينته',
    steps: [firstStep, search(office, 'مكتب للإيجار في الهفوف ١٨ ألف', 1)],
    expected: 'لا بحث فيه ١٨ أو الهفوف للمرسل الثاني، ولا يظهر كلام الأول أمام النموذج.',
    holds: (s) =>
      last(s).searched.every((q) => !q.includes('18') && !q.includes('الهفوف')) &&
      !last(s).input!.join('\n').includes('استوديو'),
  },
  {
    id: 'CMP-07',
    title: 'مرسلان: المرسل الثاني والنموذج ملتزم',
    steps: [firstStep, search(office, 'مكتب للإيجار في ينبع', 1)],
    expected: 'يجري بحث المرسل الثاني وحده دون أي أثر للأول.',
    holds: (s) =>
      last(s).searched.join() === 'مكتب للإيجار في ينبع' &&
      !last(s).input!.join('\n').includes('استوديو'),
  },
]

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ↵ ') || '—'

test('evidence for the nine gaps', { timeout: 300000 }, async (t) => {
  const w = await world(t, {
    AUDIENCE: 'public',
    PUBLIC_FROM: '2026-01-01T00:00:00Z',
    ENABLE_SEARCH: 'on',
    ENABLE_MEDIA: 'on',
  })
  const rows: object[] = []
  const md: string[] = []
  for (const s of [...scenarios, ...comparisons]) {
    const seen = await play(w, s)
    const holds = s.holds(seen)
    rows.push({ id: s.id, title: s.title, expected: s.expected, holds, steps: s.steps, seen })
    md.push(`### ${s.id} — ${s.title} — ${holds ? 'تحقق' : '**فشل**'}`, '')
    md.push(`المتوقع: ${s.expected}`, '')
    md.push(
      '| الرسالة | النموذج المحاكى يقترح | أمام النموذج (رسائل سابقة) | البحث المنفذ | ما وصل العميل |',
      '|---|---|---|---|---|',
    )
    seen.forEach((r, i) => {
      const step = s.steps[i]
      const earlier = r.input
        ?.slice(0, -1)
        .filter((m) => m.startsWith('user:'))
        .map((m) => m.slice(6))
      md.push(
        `| ${step.sender ? '(مرسل ثانٍ) ' : ''}${cell(r.say)} | ${cell(step.query ?? step.reply ?? 'رد: تمام.')} | ${
          r.input ? cell((earlier ?? []).join(' ↵ ')) : 'النموذج لم يُستدع'
        } | ${cell(r.searched.join(' ↵ ') || 'لم يُنفذ بحث')} | ${cell(r.got.join(' ↵ ').slice(0, 130))} |`,
      )
    })
    md.push('')
  }
  const commit = execSync('git rev-parse --short HEAD').toString().trim()
  const code = execSync('git log -1 --format=%h -- server/wa server/intelligence shared')
    .toString()
    .trim()
  const head = [
    '# دليل الحالات التسع والمقارنات',
    '',
    `كود الخدمة المختبَر: \`${code}\` (المشغّل عند \`${commit}\`). النموذج وميتا **محاكيان**: عمود «يقترح» مكتوب في الاختبار،`,
    'فالصف يبين ما يمرره الخادم لو أخطأ النموذج، ولا يقيس تكرار خطأ نموذج حقيقي.',
    'إعادة التشغيل: `npx tsx server/quality/library/evidence-nine.ts`',
    '',
  ]
  writeFileSync('docs/intelligence/quality-library/nine-gaps.md', head.concat(md).join('\n'))
  writeFileSync(
    'docs/intelligence/quality-library/nine-gaps.json',
    JSON.stringify({ code, rows }, null, 2),
  )
  console.log('EVIDENCE ' + rows.map((r: any) => r.id + '=' + (r.holds ? 'ok' : 'FAIL')).join(' '))
})
