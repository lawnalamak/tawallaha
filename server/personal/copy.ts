/** النصوص التي يكتبها الخادم نفسه (لا النموذج) بلغات التطبيق الخمس. */
type Copy = {
  unavailable: string
  disabled: string
  reminder: (note: string) => string
  cancelled: (names: string) => string
  notCancelled: string
  done: string
  /** ما يُقال من نتيجة التنفيذ، لا من كلام النموذج. */
  changed: { created: string; edited: string; cancelled: string }
  revised: string
  refused: string
  partly: string
  unchanged: string
  which(names: string): string
}

const copy: Record<'ar' | 'en' | 'ur' | 'hi' | 'bn', Copy> = {
  ar: {
    revised: 'عدّلت طلبك. العروض السابقة ما تنطبق على التعديل. تقدر تطلب عروض جديدة من تفاصيل الطلب.',
    unavailable: 'ما قدرت أرد الآن، وما نفذت أي شي. رسالتك محفوظة، جرّب ترسلها بعد شوي.',
    disabled: 'المساعد غير مفعّل على الخادم بعد. رسالتك محفوظة، وما نفذت أي شي.',
    reminder: (note) => 'تذكير: ' + note,
    cancelled: (names) => 'ألغيت من طلباتك: ' + names + '. هذا ما يلغي أي اتفاق تم خارج التطبيق.',
    notCancelled: 'ما ألغيت أي شي. تقدر تلغي أي طلب من صفحة «طلباتي».',
    done: 'تمام.',
    changed: { created: 'أضفت المطلوب.', edited: 'عدّلت طلبك.', cancelled: 'ألغيت طلبك.' },
    refused: 'ما غيّرت شي: التغيير المطلوب ما انطبق.',
    partly: 'وتغيير ثاني ما انطبق.',
    unchanged: 'ما تغيّر شي في طلباتك.',
    which: (names) => `أي طلب تقصد؟ ${names}. أعد كتابتها مع اسمه، أو افتح محادثته. ما غيّرت شي.`,
  },
  en: {
    revised:
      'I updated your request. The previous quotes no longer apply. You can request new quotes from the request details.',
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
    changed: {
      created: 'I added it.',
      edited: 'I updated your request.',
      cancelled: 'I cancelled your request.',
    },
    refused: 'Nothing was changed: that change was not applied.',
    partly: 'Another change was not applied.',
    unchanged: 'Nothing in your requests has changed.',
    which: (names) =>
      `Which request do you mean? ${names}. Say it again with its name, or open its chat. Nothing was changed.`,
  },
  ur: {
    revised:
      'درخواست تبدیل ہو گئی۔ پرانی قیمتیں اب لاگو نہیں ہیں۔ درخواست کی تفصیل سے نئی قیمتیں مانگیں۔',
    unavailable:
      'ابھی جواب نہیں دے سکا اور کچھ نہیں کیا گیا۔ آپ کا پیغام محفوظ ہے، تھوڑی دیر بعد دوبارہ کوشش کریں۔',
    disabled: 'سرور پر اسسٹنٹ ابھی فعال نہیں۔ آپ کا پیغام محفوظ ہے اور کچھ نہیں کیا گیا۔',
    reminder: (note) => 'یاد دہانی: ' + note,
    cancelled: (names) =>
      'آپ کی درخواستوں سے منسوخ کیا گیا: ' + names + '۔ ایپ سے باہر طے شدہ چیز منسوخ نہیں ہوئی۔',
    notCancelled: 'کچھ منسوخ نہیں کیا گیا۔ آپ «میری درخواستیں» سے منسوخ کر سکتے ہیں۔',
    done: 'ٹھیک ہے۔',
    changed: {
      created: 'شامل کر دیا۔',
      edited: 'آپ کی درخواست بدل دی۔',
      cancelled: 'آپ کی درخواست منسوخ کر دی۔',
    },
    refused: 'کچھ نہیں بدلا: مطلوبہ تبدیلی نافذ نہیں ہوئی۔',
    partly: 'ایک اور تبدیلی نافذ نہیں ہوئی۔',
    unchanged: 'آپ کی درخواستوں میں کچھ نہیں بدلا۔',
    which: (names) =>
      `آپ کی مراد کون سی درخواست ہے؟ ${names}۔ اس کے نام کے ساتھ دوبارہ لکھیں یا اس کی چیٹ کھولیں۔ کچھ نہیں بدلا۔`,
  },
  hi: {
    revised: 'अनुरोध बदल गया है। पुराने दाम अब लागू नहीं हैं। अनुरोध के विवरण में नए दाम माँग सकते हैं।',
    unavailable: 'अभी जवाब नहीं दे सका और कुछ भी नहीं किया गया। आपका संदेश सुरक्षित है, थोड़ी देर बाद फिर भेजें।',
    disabled: 'सर्वर पर सहायक अभी चालू नहीं है। आपका संदेश सुरक्षित है और कुछ नहीं किया गया।',
    reminder: (note) => 'रिमाइंडर: ' + note,
    cancelled: (names) => 'आपके अनुरोधों से रद्द किया: ' + names + '। ऐप के बाहर तय बात रद्द नहीं हुई।',
    notCancelled: 'कुछ भी रद्द नहीं किया गया। आप «मेरे अनुरोध» से रद्द कर सकते हैं।',
    done: 'ठीक है।',
    changed: {
      created: 'जोड़ दिया।',
      edited: 'आपका अनुरोध बदल दिया।',
      cancelled: 'आपका अनुरोध रद्द कर दिया।',
    },
    refused: 'कुछ नहीं बदला: माँगा गया बदलाव लागू नहीं हुआ।',
    partly: 'एक और बदलाव लागू नहीं हुआ।',
    unchanged: 'आपके अनुरोधों में कुछ नहीं बदला।',
    which: (names) =>
      `आप किस अनुरोध की बात कर रहे हैं? ${names}। नाम के साथ दोबारा लिखें या उसकी चैट खोलें। कुछ नहीं बदला।`,
  },
  bn: {
    revised: 'অনুরোধ পরিবর্তিত হয়েছে। আগের দাম আর প্রযোজ্য নয়। অনুরোধের বিবরণ থেকে নতুন দাম চাইতে পারেন।',
    unavailable: 'এখন উত্তর দিতে পারিনি, কিছুই করা হয়নি। আপনার বার্তা সংরক্ষিত আছে, একটু পরে আবার পাঠান।',
    disabled: 'সার্ভারে সহকারী এখনও চালু হয়নি। আপনার বার্তা সংরক্ষিত, কিছুই করা হয়নি।',
    reminder: (note) => 'রিমাইন্ডার: ' + note,
    cancelled: (names) => 'আপনার অনুরোধ থেকে বাতিল: ' + names + '। অ্যাপের বাইরের কোনো চুক্তি বাতিল হয়নি।',
    notCancelled: 'কিছুই বাতিল করা হয়নি। «আমার অনুরোধ» থেকে বাতিল করতে পারেন।',
    done: 'ঠিক আছে।',
    changed: {
      created: 'যোগ করেছি।',
      edited: 'আপনার অনুরোধ বদলে দিয়েছি।',
      cancelled: 'আপনার অনুরোধ বাতিল করেছি।',
    },
    refused: 'কিছুই বদলায়নি: চাওয়া পরিবর্তনটি হয়নি।',
    partly: 'আরেকটি পরিবর্তন হয়নি।',
    unchanged: 'আপনার অনুরোধে কিছুই বদলায়নি।',
    which: (names) => `কোন অনুরোধটির কথা বলছেন? ${names}। নামসহ আবার লিখুন বা তার চ্যাট খুলুন। কিছুই বদলায়নি।`,
  },
}

export function textFor(language: string | undefined, sample = ''): Copy {
  const base = language?.split('-')[0]
  if (base && base in copy) return copy[base as keyof typeof copy]
  return /\p{Script=Arabic}/u.test(sample) ? copy.ar : copy.en
}
