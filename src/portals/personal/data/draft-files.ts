/** شكل المسودة المحفوظة: العامة، ومعها مسودة كل محادثة طلب. */
import type { Attachment } from '../../../../shared/contracts/personal'

export type ThreadDraft = { text: string; attachments: Attachment[]; replyTo?: string }
export type Draft = ThreadDraft & { requestId?: string; threads?: Record<string, ThreadDraft> }

/** كل مرفقات المسودة، في العامة ومحادثات الطلبات. */
export const draftFiles = (draft?: Draft | null): Attachment[] =>
  draft
    ? [...(draft.attachments ?? []), ...Object.values(draft.threads ?? {}).flatMap((t) => t.attachments)]
    : []
