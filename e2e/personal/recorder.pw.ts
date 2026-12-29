import { expect, test } from '@playwright/test'
import { signIn, site, useRealServer } from './real.harness'

useRealServer()

test('خروج من تبويب آخر قبل وصول إذن الميكروفون يمنع بدء التسجيل', async ({ page, context }) => {
  await context.grantPermissions(['microphone'])
  await signIn(page, 'recorder-delay@example.com')
  await page.goto(site + '/app/#/chat')

  // أخّر وصول مسار الميكروفون الاصطناعي إلى التطبيق حتى تنتهي الجلسة.
  await page.evaluate(() => {
    const devices = navigator.mediaDevices
    const open = devices.getUserMedia.bind(devices)
    const allowed = new Promise<void>((resolve) => {
      window.addEventListener('allow-mic', () => resolve(), { once: true })
    })
    devices.getUserMedia = async (constraints) => {
      const stream = await open(constraints)
      document.body.dataset.mic = 'pending'
      await allowed
      Object.assign(window, { track: stream.getAudioTracks()[0] })
      return stream
    }
  })
  await page.getByRole('button', { name: 'تسجيل صوتي' }).first().click()
  await expect(page.locator('body')).toHaveAttribute('data-mic', 'pending')

  const second = await context.newPage()
  await second.goto(site + '/app/#/account')
  const name = 'سجّل الخروج من هذا الجهاز'
  await second.getByRole('button', { name }).click()
  await second.getByRole('dialog').getByRole('button', { name }).click()
  await expect(page.getByText('سجّل الدخول لنستلم طلبك')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('allow-mic')))
  await expect
    .poll(() => page.evaluate(() => (window as Window & { track?: MediaStreamTrack }).track?.readyState))
    .toBe('ended')
  await expect(page.getByRole('button', { name: 'إنهاء التسجيل' })).toHaveCount(0)
  await expect(page.locator('.draft-attachments audio')).toHaveCount(0)
})
