import { z } from 'zod'
import { categories, type Provider } from '../shared/model.js'

const names = {
  ac: ['نسمة للتكييف', 'فني التبريد', 'هواء للصيانة'],
  print: ['مداد للطباعة', 'ألوان وورق', 'مطبعة الحي'],
  tow: ['سطحة الشرق', 'ناقل السيارات', 'سطحة الخليج'],
}
export const providers: Provider[] = categories.flatMap((category) =>
  names[category].map((name, index) => ({ id: category + '-' + (index + 1), name, category })),
)

const amount = z.number().max(1_000_000).multipleOf(0.01)
const text = (max: number) => z.string().trim().min(1).max(max)
const draft = z.strictObject({
  category: z.enum(categories),
  area: text(120),
  when: text(120),
  details: text(2000),
  budget: amount.nonnegative().optional(),
  contact: z.enum(['private', 'messages', 'call']).optional(),
  urgent: z.boolean().optional(),
  safe: z.boolean().optional(),
})
const key = z.uuid()
export const intakeSchema = z.strictObject({
  text: z.string().trim().max(2000),
  draft: draft
    .partial()
    .extend({
      area: z.string().max(120).optional(),
      when: z.string().max(120).optional(),
      details: z.string().max(2000).optional(),
    })
    .optional(),
})
export const createSchema = z.strictObject({
  actor: z.literal('customer'),
  key,
  draft,
  recipients: z.array(text(50)).min(1).max(3),
})
export const actorSchema = z.enum(['customer', 'ops', ...providers.map((p) => p.id)])
const command = { actor: actorSchema, key }
export const actionSchema = z.discriminatedUnion('action', [
  z.strictObject({
    ...command,
    action: z.literal('offer'),
    price: amount.positive(),
    slot: text(120),
    terms: text(500),
    kind: z.enum(['visit', 'total']),
  }),
  z.strictObject({
    ...command,
    action: z.enum(['negotiate', 'select']),
    offerId: z.uuid(),
  }),
  z.strictObject({
    ...command,
    action: z.enum(['withdraw', 'confirm', 'start', 'finish']),
    offerId: z.uuid().optional(),
  }),
  z.strictObject({
    ...command,
    action: z.enum(['decline', 'complete', 'dispute', 'cancel']),
  }),
])
export type Command = z.infer<typeof actionSchema>
