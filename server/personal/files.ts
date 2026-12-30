/** مرفقات الحساب: تُفحص من محتواها، وتُحفظ مقطعة داخل تخزين الحساب نفسه فتُحذف معه. */
import type { Attachment } from '../../shared/contracts/personal/index.js'
import { fail, json, type Storage } from './env.js'

export const FILE_LIMIT = 15 * 1024 * 1024
const ACCOUNT_LIMIT = 100 * 1024 * 1024
// حد قيمة التخزين في Durable Objects ميجابايتان.
const CHUNK = 1024 * 1024

export type FileMeta = { name: string; mime: string; kind: 'image' | 'audio' | 'file'; size: number }

const office = new Map([
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
])

/** النوع من بايتات الملف؛ ما يقوله المتصفح لا يكفي. يعيد null لغير المسموح. */
export function sniff(bytes: Uint8Array, declared: string, name: string): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  const starts = (...head: number[]) => head.every((byte, i) => bytes[i] === byte)
  const audio = declared.startsWith('audio/')
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (ascii(0, 4) === 'GIF8') return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'audio/wav'
  if (ascii(4, 8) === 'ftyp') {
    if (/^(heic|heix|mif1)/.test(ascii(8, 12))) return 'image/heic'
    return audio || ascii(8, 11) === 'M4A' ? 'audio/mp4' : null
  }
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) return audio ? 'audio/webm' : null
  if (ascii(0, 4) === 'OggS') return 'audio/ogg'
  if (ascii(0, 3) === 'ID3' || (audio && starts(0xff, 0xfb))) return 'audio/mpeg'
  if (ascii(0, 5) === '%PDF-') return 'application/pdf'
  const extension = name.toLowerCase().split('.').pop() ?? ''
  if (starts(0x50, 0x4b, 0x03, 0x04)) return office.get(extension) ?? null
  if ((extension === 'txt' || extension === 'csv') && !bytes.subarray(0, 4096).includes(0))
    return 'text/plain'
  return null
}

const metaKey = (id: string) => 'f:' + id
const chunkKey = (id: string, n: number) => `c:${id}:${n}`

export const fileMeta = (db: Storage, id: string) => db.get<FileMeta>(metaKey(id))

export async function saveFile(
  db: Storage,
  id: string,
  name: string,
  declared: string,
  bytes: Uint8Array,
) {
  if (!/^[\w-]{8,64}$/.test(id)) return fail(400, 'invalid')
  const url = '/api/personal/files/' + id
  if (await fileMeta(db, id)) return json({ url })
  if (bytes.length > FILE_LIMIT) return fail(413, 'too_large')
  const mime = bytes.length ? sniff(bytes, declared, name) : null
  if (!mime) return fail(415, 'unsupported')
  const used = (await db.get<number>('usage')) ?? 0
  if (used + bytes.length > ACCOUNT_LIMIT) return fail(413, 'quota')
  for (let n = 0; n * CHUNK < bytes.length; n++)
    await db.put(chunkKey(id, n), bytes.slice(n * CHUNK, (n + 1) * CHUNK))
  const kind = mime.startsWith('image/') ? 'image' : mime.startsWith('audio/') ? 'audio' : 'file'
  await db.put<FileMeta>(metaKey(id), {
    name: name.replace(/[\u0000-\u001f\u007f"\\/]/g, '_').slice(0, 120) || 'file',
    mime,
    kind,
    size: bytes.length,
  })
  await db.put('usage', used + bytes.length)
  return json({ url })
}

export async function readFile(db: Storage, id: string) {
  const meta = await fileMeta(db, id)
  if (!meta) return null
  const bytes = new Uint8Array(meta.size)
  for (let n = 0; n * CHUNK < meta.size; n++)
    bytes.set((await db.get<Uint8Array>(chunkKey(id, n)))!, n * CHUNK)
  return { meta, bytes }
}

export async function serveFile(db: Storage, id: string) {
  const file = await readFile(db, id)
  if (!file) return fail(404, 'unknown')
  const inline = file.meta.kind !== 'file'
  return new Response(file.bytes, {
    headers: {
      'content-type': file.meta.mime,
      'content-length': String(file.meta.size),
      'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.meta.name)}`,
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      // مرفق خاص: لا يبقى في مخبأ المتصفح بعد الخروج أو تبدل الحساب.
      'cache-control': 'no-store',
    },
  })
}

/** مرفق الرسالة كما يعرفه الخادم، لا كما ادّعاه الطلب. */
export function stored(id: string, meta: FileMeta, claimed: Attachment): Attachment {
  return {
    id,
    kind: meta.kind,
    name: meta.name,
    mime: meta.mime,
    size: meta.size,
    url: '/api/personal/files/' + id,
    ...(meta.kind === 'audio' && claimed.durationSec !== undefined
      ? { durationSec: claimed.durationSec }
      : {}),
  }
}
