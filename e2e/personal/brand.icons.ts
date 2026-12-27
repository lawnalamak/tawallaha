/**
 * أيقونات الويب وأندرويد وآيفون والمتجر من الشعار المعتمد (TW-BRAND-01) كما هو: تصغير ووضع في
 * المنتصف فقط، دون قص أو إعادة رسم. التشغيل: `npx tsx e2e/personal/brand.icons.ts`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { chromium } from '@playwright/test'

const root = fileURLToPath(new URL('../..', import.meta.url))
const res = join(root, 'src/portals/personal/android/app/src/main/res/drawable-xxxhdpi')
const web = join(root, 'src/portals/personal/public/icons')
const logo = readFileSync(join(root, 'src/portals/personal/public/brand/friend.webp'))

/** `radius`: نصف قطر أصغر دائرة تضم الشخصية، نسبةً إلى ضلع الصورة الناتجة. */
const outputs = [
  { file: join(web, 'favicon.png'), side: 64, radius: 0.5, fill: null },
  { file: join(web, 'icon-192.png'), side: 192, radius: 0.48, fill: null },
  { file: join(web, 'icon-512.png'), side: 512, radius: 0.48, fill: null },
  // الأيقونة المقنعة: المنطقة المضمونة دائرة نصف قطرها 40٪.
  { file: join(web, 'maskable-512.png'), side: 512, radius: 0.398, fill: '#ffffff' },
  { file: join(web, 'apple-touch.png'), side: 180, radius: 0.44, fill: '#ffffff' },
  // الأيقونة التكيفية 108dp، والمنطقة المضمونة تحت أي قناع دائرة قطرها 66dp.
  { file: join(res, 'ic_launcher_foreground.png'), side: 432, radius: 33 / 108, fill: null },
  { file: join(res, 'splash.png'), side: 768, radius: 0.46, fill: null },
  // أيقونة آيفون: مربع كامل دون شفافية، والنظام يقص الزوايا.
  {
    file: join(
      root,
      'src/portals/personal/ios/Tawallaha/Assets.xcassets/AppIcon.appiconset/icon-1024.png',
    ),
    side: 1024,
    radius: 0.44,
    fill: '#ffffff',
    // App Store يرفض أيقونة فيها قناة شفافية.
    opaque: true,
  },
  // متجر Play يقص الزوايا بنفسه، فنبقي الشخصية داخلها على خلفية بيضاء.
  {
    file: join(root, 'docs/portals/personal/store/icon-512.png'),
    side: 512,
    radius: 0.44,
    fill: '#ffffff',
  },
]

/** ‏PNG بثلاث قنوات: المتصفح يكتب قناة الشفافية دائمًا. */
function rgb(side: number, pixels: Buffer) {
  const rows = Buffer.alloc(side * (side * 3 + 1))
  for (let y = 0; y < side; y++)
    pixels.copy(rows, y * (side * 3 + 1) + 1, y * side * 3, (y + 1) * side * 3)
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(side, 0)
  header.writeUInt32BE(side, 4)
  header.set([8, 2], 8)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
try {
  const page = await browser.newPage()
  // tsx يغلف الدوال المسماة بـ __name، ولا وجود له في المتصفح.
  await page.evaluate('globalThis.__name = (fn) => fn')
  const made = await page.evaluate(
    async ({ source, outputs }) => {
      const image = new Image()
      image.src = source
      await image.decode()
      const { width, height } = image
      const probe = new OffscreenCanvas(width, height).getContext('2d')!
      probe.drawImage(image, 0, 0)
      const alpha = probe.getImageData(0, 0, width, height).data
      const points: [number, number][] = []
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) if (alpha[(y * width + x) * 4 + 3] > 8) points.push([x, y])
      // أصغر دائرة محيطة (تقريب Bădoiu–Clarkson): نقترب كل مرة من أبعد نقطة.
      let [cx, cy] = [width / 2, height / 2]
      const farthest = () => {
        let best = points[0]
        let distance = 0
        for (const p of points) {
          const d = (p[0] - cx) ** 2 + (p[1] - cy) ** 2
          if (d > distance) [best, distance] = [p, d]
        }
        return { point: best, distance: Math.sqrt(distance) }
      }
      for (let i = 1; i <= 400; i++) {
        const { point } = farthest()
        cx += (point[0] - cx) / (i + 1)
        cy += (point[1] - cy) / (i + 1)
      }
      const r = farthest().distance
      return outputs.map((out) => {
        const { side, radius, fill } = out
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = side
        const context = canvas.getContext('2d', { alpha: !fill })!
        if (fill) {
          context.fillStyle = fill
          context.fillRect(0, 0, side, side)
        }
        const scale = (side * radius) / (r + 1)
        context.imageSmoothingQuality = 'high'
        context.drawImage(
          image,
          side / 2 - cx * scale,
          side / 2 - cy * scale,
          width * scale,
          height * scale,
        )
        if (!('opaque' in out)) return canvas.toDataURL('image/png')
        // البكسلات نفسها دون قناة الشفافية، لتُكتب PNG خارج المتصفح.
        const data = context.getImageData(0, 0, side, side).data
        let text = ''
        for (let at = 0; at < data.length; at += 4)
          text += String.fromCharCode(data[at], data[at + 1], data[at + 2])
        return btoa(text)
      })
    },
    { source: 'data:image/webp;base64,' + logo.toString('base64'), outputs },
  )
  outputs.forEach((out, i) =>
    writeFileSync(
      out.file,
      'opaque' in out
        ? rgb(out.side, Buffer.from(made[i], 'base64'))
        : Buffer.from(made[i].split(',')[1], 'base64'),
    ),
  )
} finally {
  await browser.close()
}
