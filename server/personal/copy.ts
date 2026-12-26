/** النصوص التي يكتبها الخادم نفسه (لا النموذج) بلغات التطبيق الخمس. */
type Copy = {
  unavailable: string
  disabled: string
  reminder: (note: string) => string
  cancelled: (names: string) => string
  notCancelled: string
  done: string
}

const copy: Record<'ar' | 'en' | 'ur' | 'hi' | 'bn', Copy> = {
  ar: {
    unavailable: 'ما قدرت أرد الآن، وما نفذت أي شي. رسالتك محفوظة، جرّب ترسلها بعد شوي.',
    disabled: 'المساعد غير مفعّل على الخادم بعد. رسالتك محفوظة، وما نفذت أي شي.',
    reminder: (note) => 'تذكير: ' + note,
    cancelled: (names) => 'ألغيت من طلباتك: ' + names + '. هذا ما يلغي أي اتفاق تم خارج التطبيق.',
    notCancelled: 'ما ألغيت أي شي. تقدر تلغي أي طلب من صفحة «طلباتي».',
    done: 'تمام.',
  },
  en: {
    unavailable:
      'I could not reply just now and nothing was done. Your message is saved; try again shortly.',
    disabled:
      'The assistant is not enabled on the server yet. Your message is saved and nothing was done.',
    reminder: (note) => 'Reminder: ' + note,
    cancelled: (names) =>
      'Cancelled from your requests: ' +
      names +
      '. This does not cancel anything agreed outside the app.',
    notCancelled: 'I have not cancelled anything. You can cancel any request from “My requests”.',
    done: 'OK.',
  },
  ur: {
    unavailable:
      'ابھی جواب نہیں دے سکا اور کچھ نہیں کیا گیا۔ آپ کا پیغام محفوظ ہے، تھوڑی دیر بعد دوبارہ کوشش کریں۔',
    disabled: 'سرور پر اسسٹنٹ ابھی فعال نہیں۔ آپ کا پیغام محفوظ ہے اور کچھ نہیں کیا گیا۔',
    reminder: (note) => 'یاد دہانی: ' + note,
    cancelled: (names) =>
      'آپ کی درخواستوں سے منسوخ کیا گیا: ' + names + '۔ ایپ سے باہر طے شدہ چیز منسوخ نہیں ہوئی۔',
    notCancelled: 'کچھ منسوخ نہیں کیا گیا۔ آپ «میری درخواستیں» سے منسوخ کر سکتے ہیں۔',
    done: 'ٹھیک ہے۔',
  },
  hi: {
    unavailable: 'अभी जवाब नहीं दे सका और कुछ भी नहीं किया गया। आपका संदेश सुरक्षित है, थोड़ी देर बाद फिर भेजें।',
    disabled: 'सर्वर पर सहायक अभी चालू नहीं है। आपका संदेश सुरक्षित है और कुछ नहीं किया गया।',
    reminder: (note) => 'रिमाइंडर: ' + note,
    cancelled: (names) => 'आपके अनुरोधों से रद्द किया: ' + names + '। ऐप के बाहर तय बात रद्द नहीं हुई।',
    notCancelled: 'कुछ भी रद्द नहीं किया गया। आप «मेरे अनुरोध» से रद्द कर सकते हैं।',
    done: 'ठीक है।',
  },
  bn: {
    unavailable: 'এখন উত্তর দিতে পারিনি, কিছুই করা হয়নি। আপনার বার্তা সংরক্ষিত আছে, একটু পরে আবার পাঠান।',
    disabled: 'সার্ভারে সহকারী এখনও চালু হয়নি। আপনার বার্তা সংরক্ষিত, কিছুই করা হয়নি।',
    reminder: (note) => 'রিমাইন্ডার: ' + note,
    cancelled: (names) => 'আপনার অনুরোধ থেকে বাতিল: ' + names + '। অ্যাপের বাইরের কোনো চুক্তি বাতিল হয়নি।',
    notCancelled: 'কিছুই বাতিল করা হয়নি। «আমার অনুরোধ» থেকে বাতিল করতে পারেন।',
    done: 'ঠিক আছে।',
  },
}

export function textFor(language: string | undefined, sample = ''): Copy {
  const base = language?.split('-')[0]
  if (base && base in copy) return copy[base as keyof typeof copy]
  return /\p{Script=Arabic}/u.test(sample) ? copy.ar : copy.en
}
