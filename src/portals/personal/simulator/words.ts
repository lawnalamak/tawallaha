/** نصوص المحاكي: لا تدخل إلا بناء الاختبار. */
import type { Lang } from '../i18n'

const ar = {
  demoBanner: 'نسخة تجريبية: لا بحث ولا تواصل فعلي.',
  demoCodeHint: 'نسخة تجريبية: لا يُرسل بريد. رمزك {code}',
  simNewUser: 'محاكاة: وصل الرمز من مستخدم جديد',
  simOldUser: 'محاكاة: وصل الرمز من مستخدم واتساب سابق',
  loadExamples: 'جرّب بأمثلة',
  simulate: 'محاكاة: الخطوة التالية',
  simulateProblem: 'محاكاة: مشكلة',
  memoryDemo: 'في هذه النسخة تُحفظ على جهازك فقط ولا يستخدمها أي ذكاء.',
  rateDemo: 'في النسخة التجريبية لا يُرسل التقييم لأحد.',
}

export type SimulatorKey = keyof typeof ar

export const words: Record<Lang, Record<SimulatorKey, string>> = {
  ar,
  en: {
    demoBanner: 'Demo: nothing is really searched or sent.',
    demoCodeHint: 'Demo: no email is sent. Your code is {code}',
    simNewUser: 'Simulate: code arrives from a new user',
    simOldUser: 'Simulate: code arrives from a returning WhatsApp user',
    loadExamples: 'Try with samples',
    simulate: 'Simulate: next step',
    simulateProblem: 'Simulate: problem',
    memoryDemo: 'In this version they stay on your device and no AI uses them.',
    rateDemo: 'In the demo the rating is not sent to anyone.',
  },
  ur: {
    demoBanner: 'آزمائشی نسخہ: حقیقت میں کچھ تلاش یا بھیجا نہیں جاتا۔',
    demoCodeHint: 'ڈیمو: کوئی ای میل نہیں جاتی۔ آپ کا کوڈ {code} ہے',
    simNewUser: 'نقل: نئے صارف کا کوڈ آیا',
    simOldUser: 'نقل: پرانے واٹس ایپ صارف کا کوڈ آیا',
    loadExamples: 'مثالوں سے آزمائیں',
    simulate: 'نقل: اگلا مرحلہ',
    simulateProblem: 'نقل: مسئلہ',
    memoryDemo: 'اس نسخے میں صرف آپ کے آلے پر رہتی ہیں۔',
    rateDemo: 'آزمائشی نسخے میں رائے کسی کو نہیں بھیجی جاتی۔',
  },
  hi: {
    demoBanner: 'डेमो: असल में कुछ खोजा या भेजा नहीं जाता।',
    demoCodeHint: 'डेमो: कोई ईमेल नहीं भेजा जाता। आपका कोड {code} है',
    simNewUser: 'सिमुलेट: नए उपयोगकर्ता का कोड आया',
    simOldUser: 'सिमुलेट: पुराने WhatsApp उपयोगकर्ता का कोड आया',
    loadExamples: 'नमूनों से आज़माएँ',
    simulate: 'सिमुलेट: अगला चरण',
    simulateProblem: 'सिमुलेट: दिक्कत',
    memoryDemo: 'इस संस्करण में ये सिर्फ़ आपके डिवाइस पर रहती हैं।',
    rateDemo: 'डेमो में रेटिंग किसी को नहीं भेजी जाती।',
  },
  bn: {
    demoBanner: 'ডেমো: আসলে কিছু খোঁজা বা পাঠানো হয় না।',
    demoCodeHint: 'ডেমো: কোনো ইমেইল পাঠানো হয় না। আপনার কোড {code}',
    simNewUser: 'সিমুলেট: নতুন ব্যবহারকারীর কোড এল',
    simOldUser: 'সিমুলেট: আগের WhatsApp ব্যবহারকারীর কোড এল',
    loadExamples: 'নমুনা দিয়ে দেখুন',
    simulate: 'সিমুলেট: পরের ধাপ',
    simulateProblem: 'সিমুলেট: সমস্যা',
    memoryDemo: 'এই সংস্করণে শুধু আপনার ডিভাইসে থাকে।',
    rateDemo: 'ডেমোতে রেটিং কাউকে পাঠানো হয় না।',
  },
}
