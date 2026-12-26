// Built-in copy works when the model is unavailable. Conversational replies can use any language.
const ar = {
  hello: 'يا هلا',
  intro: 'أنا تولاها، مساعدك الذكي على واتساب.',
  search: 'أبحث لك وأجيب لك المصادر.',
  help: 'أجاوب على أسئلتك، أقارن الخيارات، وأرتّب لك خطة أو أجهّز رسالة ترسلها.',
  example: 'مثلاً «دور لي فني مكيف قريب» أو «رتّب لي رحلة بميزانيتي».',
  limits: 'حالياً ما أتواصل مع جهات أو أحجز أو أرسل تذكيرات تلقائية.',
  media: 'اكتب لي أو أرسل صوت أو صورة.',
  ask: 'وش ودّك أتولّاه عنك؟',
  reset: 'مسحت سياق المحادثة. وش تبي أتولّاه لك؟',
  mediaError: 'ما قدرت أقرأ المرفق. اكتب لي طلبك بدون معلومات حساسة.',
  retry: 'تعذّر عليّ إكمال طلبك الآن. ما تواصلت مع أي جهة. جرّب ترسله مرة ثانية.',
  draft: 'مسودة لك، ما أرسلتها لأحد',
  noSearch: 'ما قدرت أتحقق من نتائج موثّقة لهالطلب. تقدر تعطيني تفاصيل أكثر أو اسم مصدر تفضّله؟',
  sources: 'هذي مصادر بحثت فيها، لكن ما قدرت أتأكد من التفاصيل المطلوبة.',
  verify: 'بحسب المصادر المنشورة، والتوفر يحتاج تأكيد',
  unavailable: 'ما قدرت أنفّذ هالخطوة. وش أهم شيء تبيني أساعدك فيه الآن؟',
}
const messages: Record<string, typeof ar> = {
  ar,
  en: {
    hello: 'Hi',
    intro: 'I’m Tawallaha, your AI assistant on WhatsApp.',
    search: 'I can search the web and share sources.',
    help: 'I can answer questions, compare options, plan your day or draft a message for you.',
    example: 'Try “Find an AC technician nearby” or “Plan a trip within my budget.”',
    limits: 'I can’t contact anyone, book or schedule reminders yet.',
    media: 'Send text, a voice note or a photo.',
    ask: 'What can I help with?',
    reset: 'I cleared the chat context. What would you like to do next?',
    mediaError: 'I couldn’t read the attachment. Please type your request without sensitive details.',
    retry: 'I couldn’t finish this request. I haven’t contacted anyone. Please try again.',
    draft: 'Draft only. I haven’t sent this to anyone.',
    noSearch: 'I couldn’t verify any results. Can you share more details or a preferred source?',
    sources: 'I checked these sources but couldn’t confirm the details.',
    verify: 'From public sources. Please confirm availability.',
    unavailable: 'I couldn’t complete that step. What would you like help with?',
  },
  ur: {
    hello: 'خوش آمدید',
    intro: 'میں تولاها ہوں، واٹس ایپ پر آپ کا اے آئی معاون۔',
    search: 'میں معلومات تلاش کر کے ان کے ذرائع بھی بتا سکتا ہوں۔',
    help: 'میں سوالوں کے جواب دے سکتا ہوں، قیمتوں کا موازنہ کر سکتا ہوں، منصوبہ بنا سکتا ہوں یا پیغام لکھ سکتا ہوں۔',
    example: 'مثلاً «قریب کوئی اے سی ٹیکنیشن ڈھونڈیں» یا «میرے بجٹ میں سفر کا منصوبہ بنائیں»۔',
    limits: 'فی الحال میں کسی سے رابطہ، بکنگ یا خودکار یاد دہانی نہیں کر سکتا۔',
    media: 'لکھ کر، وائس نوٹ یا تصویر بھیجیں۔',
    ask: 'آپ کو کس کام میں مدد چاہیے؟',
    reset: 'گفتگو کا پچھلا سیاق ہٹا دیا ہے۔ اب کیا مدد چاہیے؟',
    mediaError: 'فائل سمجھ نہیں آئی۔ ذاتی معلومات کے بغیر اپنا سوال لکھ کر بھیجیں۔',
    retry: 'درخواست مکمل نہیں ہو سکی۔ کسی سے رابطہ نہیں کیا۔ دوبارہ کوشش کریں۔',
    draft: 'یہ صرف مسودہ ہے۔ کسی کو نہیں بھیجا گیا۔',
    noSearch: 'نتائج کی تصدیق نہیں ہو سکی۔ مزید تفصیل یا کسی ذریعے کا نام بتائیں۔',
    sources: 'یہ ذرائع دیکھے، مگر تفصیلات کی تصدیق نہیں ہو سکی۔',
    verify: 'یہ معلومات عوامی ذرائع سے ہیں۔ دستیابی کی تصدیق کر لیں۔',
    unavailable: 'یہ کام مکمل نہیں ہو سکا۔ آپ کو کس چیز میں مدد چاہیے؟',
  },
  hi: {
    hello: 'नमस्ते',
    intro: 'मैं Tawallaha हूँ, WhatsApp पर आपका एआई सहायक।',
    search: 'मैं जानकारी ढूँढकर उसके स्रोत बता सकता हूँ।',
    help: 'मैं सवालों के जवाब दे सकता हूँ, विकल्पों की तुलना कर सकता हूँ, योजना बना सकता हूँ या संदेश लिख सकता हूँ।',
    example: 'जैसे “पास में एसी मैकेनिक ढूँढो” या “मेरे बजट में यात्रा की योजना बनाओ।”',
    limits: 'अभी मैं किसी से संपर्क, बुकिंग या अपने आप रिमाइंडर नहीं भेज सकता।',
    media: 'लिखकर, वॉइस नोट या फ़ोटो भेजें।',
    ask: 'आपको किस काम में मदद चाहिए?',
    reset: 'पिछली बातचीत का संदर्भ हटा दिया है। अब क्या करना है?',
    mediaError: 'फ़ाइल समझ नहीं आई। निजी जानकारी के बिना अपना सवाल लिखकर भेजें।',
    retry: 'काम पूरा नहीं हो पाया। किसी से संपर्क नहीं किया है। फिर कोशिश करें।',
    draft: 'यह सिर्फ़ मसौदा है। इसे किसी को नहीं भेजा गया है।',
    noSearch: 'नतीजों की पुष्टि नहीं हो पाई। थोड़ा और बताएँ या कोई स्रोत सुझाएँ।',
    sources: 'इन स्रोतों में देखा, लेकिन जानकारी की पुष्टि नहीं हो पाई।',
    verify: 'सार्वजनिक स्रोतों से मिली जानकारी। उपलब्धता की पुष्टि कर लें।',
    unavailable: 'यह काम पूरा नहीं हो पाया। आपको किस चीज़ में मदद चाहिए?',
  },
  bn: {
    hello: 'স্বাগতম',
    intro: 'আমি তাওয়াল্লাহা, WhatsApp-এ আপনার এআই সহকারী।',
    search: 'আমি তথ্য খুঁজে তার সূত্র দিতে পারি।',
    help: 'প্রশ্নের উত্তর দিতে, বিকল্প তুলনা করতে, পরিকল্পনা করতে বা মেসেজ লিখতে সাহায্য করতে পারি।',
    example: 'যেমন “কাছাকাছি এসি মিস্ত্রি খুঁজে দাও” বা “আমার বাজেট অনুযায়ী ভ্রমণের পরিকল্পনা করো।”',
    limits: 'এখনও কারও সঙ্গে যোগাযোগ, বুকিং বা স্বয়ংক্রিয় রিমাইন্ডার পাঠাতে পারি না।',
    media: 'লিখে, ভয়েস নোট বা ছবি পাঠান।',
    ask: 'কীভাবে সাহায্য করতে পারি?',
    reset: 'আগের কথোপকথনের প্রসঙ্গ মুছে দিয়েছি। এবার কী করতে চান?',
    mediaError: 'ফাইলটি বুঝতে পারিনি। ব্যক্তিগত তথ্য বাদ দিয়ে লিখে পাঠান।',
    retry: 'অনুরোধটি সম্পন্ন হয়নি। কারও সঙ্গে যোগাযোগ করিনি। আবার চেষ্টা করুন।',
    draft: 'এটি শুধু খসড়া। কাউকে পাঠানো হয়নি।',
    noSearch: 'ফলাফল যাচাই করতে পারিনি। আরেকটু বিস্তারিত বা পছন্দের সূত্র জানাবেন?',
    sources: 'এই সূত্রগুলো দেখেছি, তবে তথ্য নিশ্চিত করতে পারিনি।',
    verify: 'প্রকাশ্য সূত্র থেকে পাওয়া তথ্য। প্রাপ্যতা নিশ্চিত করে নিন।',
    unavailable: 'কাজটি সম্পন্ন করতে পারিনি। কী সাহায্য দরকার?',
  },
}
// Roman Urdu and conversational Hindi share everyday phrasing in Latin script.
const romanHindustani: typeof ar = {
  hello: 'Namaste',
  intro: 'Main Tawallaha hoon, WhatsApp par aapka AI assistant.',
  search: 'Main web par dhoondh kar links de sakta hoon.',
  help: 'Main sawaalon ke jawaab, options ka comparison, plan ya message likhne mein madad kar sakta hoon.',
  example: 'Jaise “Paas mein AC mechanic dhoondho” ya “Mere budget mein trip plan karo”.',
  limits: 'Abhi main kisi se contact, booking ya reminder set nahi kar sakta.',
  media: 'Text, voice note ya photo bhejein.',
  ask: 'Aapko kis kaam mein madad chahiye?',
  reset: 'Pichhli baat hata di hai. Ab kya karna hai?',
  mediaError: 'File samajh nahi aayi. Private details ke bina apna sawaal likh kar bhejein.',
  retry: 'Kaam poora nahi hua. Kisi se contact nahi kiya. Dobara koshish karein.',
  draft: 'Yeh sirf draft hai. Kisi ko nahi bheja gaya.',
  noSearch: 'Results verify nahi ho sake. Thodi aur jaankari de sakte hain?',
  sources: 'Yeh links dekhe, lekin details confirm nahi ho sakin.',
  verify: 'Public sources ke mutabiq. Availability confirm kar lein.',
  unavailable: 'Yeh kaam nahi ho saka. Aur kya madad chahiye?',
}
const romanBangla: typeof ar = {
  hello: 'Shagotom',
  intro: 'Ami Tawallaha, WhatsApp-e apnar AI assistant.',
  search: 'Ami web-e khuje link dite pari.',
  help: 'Proshner uttor dite, tulona korte, plan korte ba message likhte shahajjo korte pari.',
  example: 'Jemon “Kachhe AC mistri khuje dao” ba “Amar budget-e trip plan koro”.',
  limits: 'Ekhono jogajog, booking ba reminder set korte pari na.',
  media: 'Text, voice note ba chhobi pathan.',
  ask: 'Ki bhabe shahajjo korte pari?',
  reset: 'Ager kotha muche diyechi. Ebar ki korte chan?',
  mediaError: 'File bujhte parini. Byaktigoto tothyo chhara proshno likhe pathan.',
  retry: 'Kajti shesh hoyni. Karo sathe jogajog korini. Abar cheshta korun.',
  draft: 'Eta shudhu khosra. Kauke pathano hoyni.',
  noSearch: 'Folafol jachai korte parini. Ektu bistarito bolben?',
  sources: 'Ei linkgulo dekhechi, kintu tothyo nishchit korte parini.',
  verify: 'Prokashito tothyo onujayi. Pawa jabe ki na nishchit kore nin.',
  unavailable: 'Kajti holo na. Ar ki shahajjo korte pari?',
}
export function copyFor(language: string) {
  const [base, script] = language.toLowerCase().split('-')
  if (script === 'latn' && (base === 'hi' || base === 'ur')) return romanHindustani
  if (script === 'latn' && base === 'bn') return romanBangla
  return Object.hasOwn(messages, base) ? messages[base] : messages.en
}
// Only use strong cues. English requests to translate into a native script must stay intact.
export function romanHint(text: string) {
  if (
    !/^[\p{Script=Latin}\p{M}\p{N}\p{P}\p{S}\s]+$/u.test(text) ||
    /\b(?:translate|translation|tarjuma|anuvad|onubad|script|lipi|hindi|urdu|bangla|bengali|english|arabic|devanagari)\b/i.test(
      text,
    )
  )
    return
  const words = new Set(text.toLowerCase().match(/[a-z]+/g))
  const hits = (terms: string[]) => terms.filter((term) => words.has(term)).length
  if (
    hits([
      'amar',
      'ami',
      'amake',
      'apni',
      'ekta',
      'chai',
      'kothay',
      'korun',
      'koren',
      'korte',
      'ache',
      'lagbe',
      'dorkar',
      'khuje',
      'din',
      'shahajjo',
    ]) >= 2
  )
    return 'bn-Latn'
  if (
    hits([
      'mujhe',
      'mera',
      'meri',
      'aap',
      'kaise',
      'kyun',
      'karna',
      'kya',
      'hai',
      'hoon',
      'hain',
      'chahiye',
      'madad',
      'batao',
      'bataiye',
      'kahan',
      'mujhko',
      'liye',
      'karo',
      'karein',
    ]) >= 2
  )
    return 'hi-Latn'
}
export function languageHint(text: string, previous = 'ar') {
  const trimmed = text.trim()
  if (!/\p{L}/u.test(trimmed)) return previous
  if (/[\u0980-\u09ff]/u.test(trimmed)) return 'bn'
  if (/[\u0900-\u097f]/u.test(trimmed)) return 'hi'
  if (/[ٹڈڑںھہہےۓ]|مجھے|شکریہ|آپ|سلام علیکم|نئی درخواست/u.test(trimmed)) return 'ur'
  if (/\p{Script=Arabic}/u.test(trimmed))
    return previous === 'ur' && /^(سلام|السلام عليكم|نعم|تمام)$/u.test(trimmed) ? previous : 'ar'
  if (/^(ok|yes|no|thanks?)$/i.test(trimmed)) return previous
  return romanHint(trimmed) ?? 'en'
}

const greetingRules: [string, RegExp][] = [
  [
    'ar',
    /^(?:السلام عليكم(?: ورحمة الله(?: وبركاته)?)?|سلام عليكم|هلا+|هلا والله|يا هلا|مرحبا+|مرحباً|[أا]هل[اًين]+|صباح الخير|مساء الخير|سلام)(?: يا تولاها)?$/u,
  ],
  ['en', /^(?:hi|hey|hello|good morning|good evening)(?: tawallaha)?$/i],
  ['ur', /^(?:السلام علیکم|اسلام علیکم|سلام علیکم|ہیلو|آداب)$/u],
  ['hi', /^(?:नमस्ते|नमस्कार|हैलो|हेलो)$/u],
  ['hi-Latn', /^namaste$/i],
  ['bn', /^(?:হ্যালো|হাই|নমস্কার|আসসালামু আলাইকুম)$/u],
]
const questions: [string, RegExp][] = [
  [
    'ar',
    /^(?:وش|ايش|إيش|كيف|وشو) (?:تسوي|تقدم|خدماتك|فايدتك|تقدر (?:تسوي|تسوي لي|تساعدني|تخدمني)|تساعدني|تخدمني)$/u,
  ],
  ['en', /^(what can you do|how can you help(?: me)?)$/i],
  ['ur', /^آپ کیا کر سکتے ہیں$/u],
  ['hi', /^आप क्या कर सकते हैं$/u],
  ['bn', /^আপনি (?:কী|কি) করতে পারেন$/u],
]
export function welcome(
  text: string,
  previous: string | undefined,
  options: { search: boolean; media: boolean },
) {
  const phrase = text
    .trim()
    .replace(/[! .،؟?۔।👋]+$/gu, '')
    .trim()
  const question = questions.find(([, re]) => re.test(phrase))
  const match = question ?? greetingRules.find(([, re]) => re.test(phrase))
  if (!match) return
  const language = previous === 'ur' && /^(سلام|السلام عليكم)$/u.test(phrase) ? 'ur' : match[0]
  const m = copyFor(language)
  let hello = m.hello
  if (language === 'ar') {
    if (phrase.includes('سلام عليكم')) hello = 'وعليكم السلام'
    if (phrase.startsWith('صباح')) hello = 'صباح النور'
    if (phrase.startsWith('مساء')) hello = 'مساء النور'
  }
  if (language === 'ur' && phrase.includes('سلام')) hello = 'وعلیکم السلام'
  if (phrase === 'আসসালামু আলাইকুম') hello = 'ওয়ালাইকুম আসসালাম'
  return {
    language,
    reply: [
      (question ? '' : hello + ' 👋 ') + m.intro,
      [options.search && m.search, m.help].filter(Boolean).join(' '),
      options.search && m.example,
      question && m.limits,
      [options.media && m.media, m.ask].filter(Boolean).join(' '),
    ]
      .filter(Boolean)
      .join('\n'),
  }
}

// A bare budget is ambiguous. Only intercept after a direct budget question,
// and keep the amount in the thread for the next turn.
const currencyQuestions: Record<string, string> = {
  ar: 'بأي عملة ميزانيتك؟',
  en: 'Which currency is your budget in?',
  hi: 'आपका बजट किस मुद्रा में है?',
  ur: 'آپ کا بجٹ کس کرنسی میں ہے؟',
  bn: 'আপনার বাজেট কোন মুদ্রায়?',
  'hi-Latn': 'Aapka budget kis currency mein hai?',
  'ur-Latn': 'Aapka budget kis currency mein hai?',
  'bn-Latn': 'Apnar budget kon mudray?',
}
const budget = /ميزاني|\bbudget\b|بجٹ|बजट|বাজেট/iu
const currency =
  /\p{Sc}|\b(?:sar|usd|aed|eur|inr|pkr|bdt|gbp|egp|qar|kwd|bhd|omr|cad|aud|jpy|cny|riyals?|rupees?|taka|dollars?|euros?|pounds?|dirhams?|dinars?|currency)\b|ريال|درهم|دينار|دولار|جنيه|يورو|ر\.س|عملة|روپ|کرنسی|ڈالر|रुप|रियाल|मुद्रा|डॉलर|টাকা|রিয়াল|রিয়াল|মুদ্রা|ডলার/iu
export function clarifyCurrency(
  language: string | undefined,
  amount: string,
  turns: { role: string; content: string }[],
) {
  if (!language || !/^\p{Nd}+(?:[.,٫٬]\p{Nd}+)*$/u.test(amount.trim())) return
  const last = turns.at(-1)
  if (
    last?.role !== 'assistant' ||
    !budget.test(last.content) ||
    turns.some((t) => currency.test(t.content))
  )
    return
  const key = language.includes('-Latn') ? language : language.split('-')[0]
  return Object.hasOwn(currencyQuestions, key) ? currencyQuestions[key] : undefined
}
