import { useEffect, useState } from 'react'
import { usePrefs } from '../ui/prefs'

type Channels = { email: boolean; whatsapp: boolean; providers: boolean }
export function useChannels(active: boolean) {
  const [channels, setChannels] = useState<Channels | null>(null)
  const [round, setRound] = useState(0)
  const blocked = channels?.email === false && !channels.whatsapp
  // يُعاد السؤال عند الرجوع إلى التطبيق، وكل نصف دقيقة ما دام الدخول كله متعذرًا.
  useEffect(() => {
    if (!active) return
    const again = () => {
      if (document.visibilityState === 'visible') setRound((n) => n + 1)
    }
    document.addEventListener('visibilitychange', again)
    window.addEventListener('online', again)
    const timer = blocked ? window.setInterval(again, 30_000) : undefined
    return () => {
      document.removeEventListener('visibilitychange', again)
      window.removeEventListener('online', again)
      window.clearInterval(timer)
    }
  }, [active, blocked])
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 5000)
    let current = true
    fetch('/api/personal/health', {
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'x-tawallaha-client': 'personal' },
    })
      .then(async (response) => {
        if (!response.ok) return
        const data = await response.json()
        if (
          current &&
          data?.ok === true &&
          typeof data.email === 'boolean' &&
          typeof data.whatsapp === 'boolean'
        )
          setChannels({ email: data.email, whatsapp: data.whatsapp, providers: data.providers === true })
      })
      .catch(() => {
        /* An offline check must not block an existing session. */
      })
      .finally(() => window.clearTimeout(timeout))
    return () => {
      current = false
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [active, round])
  return active ? channels : null
}

const message = {
  ar: 'تسجيل الدخول غير متاح حاليًا. تقدر ترسل طلبك مباشرة على واتساب.',
  en: 'Sign-in is currently unavailable. Send your request directly on WhatsApp.',
  ur: 'فی الحال سائن ان دستیاب نہیں۔ اپنی درخواست واٹس ایپ پر بھیجیں۔',
  hi: 'साइन इन अभी उपलब्ध नहीं है। अपना अनुरोध सीधे WhatsApp पर भेजें।',
  bn: 'এই মুহূর্তে সাইন ইন করা যাচ্ছে না। সরাসরি WhatsApp-এ অনুরোধ পাঠান।',
}

export function DirectContact() {
  const { lang } = usePrefs()
  return (
    <section className="panel stack" role="status">
      <p>{message[lang]}</p>
      <a className="button" href="https://wa.me/966530999475" target="_blank" rel="noreferrer noopener">
        {
          {
            ar: 'ابدأ طلبك على واتساب',
            en: 'Start on WhatsApp',
            ur: 'واٹس ایپ کھولیں',
            hi: 'WhatsApp खोलें',
            bn: 'WhatsApp খুলুন',
          }[lang]
        }
      </a>
    </section>
  )
}
