// Built-in copy works when the model is unavailable. Conversational replies can use any language.
const ar = {
  hello: 'يا هلا',
  intro: 'معك تولاها، مساعدك الذكي.',
  search: 'أبحث لك وأجيب لك المصادر.',
  help: 'أجاوب على أسئلتك، أقارن الخيارات، وأرتّب لك خطة أو أجهّز رسالة ترسلها.',
  example: 'مثلاً «دور لي فني مكيف قريب» أو «رتّب لي رحلة بميزانيتي».',
  limits: 'حالياً ما أتواصل مع جهات أو أحجز أو أرسل تذكيرات تلقائية.',
  media: 'اكتب لي أو أرسل صوت أو صورة.',
  forwardedCard: 'وصلتني رسالة المحل. وش تبي أساعدك فيه بخصوصها؟',
  ask: 'وش ودّك أتولّاه عنك؟',
  reset: 'مسحت سياق المحادثة. وش تبي أتولّاه لك؟',
  mediaError: 'ما قدرت أقرأ المرفق. اكتب لي طلبك بدون معلومات حساسة.',
  retry: 'تعذّر عليّ إكمال طلبك الآن. ما تواصلت مع أي جهة. جرّب ترسله مرة ثانية.',
  draft: 'مسودة لك، ما أرسلتها لأحد',
  noSearch: 'ما قدرت أتحقق من نتائج موثّقة لهالطلب. تقدر تعطيني تفاصيل أكثر أو اسم مصدر تفضّله؟',
  sources: 'هذي مصادر بحثت فيها، لكن ما قدرت أتأكد من التفاصيل المطلوبة.',
  verify: 'بحسب المصادر المنشورة، والتوفر يحتاج تأكيد',
  unavailable: 'ما قدرت أنفّذ هالخطوة. وش أهم شيء تبيني أساعدك فيه الآن؟',
  lateClose:
    'ما أقدر أتأكد إن رسالة الإلغاء أرسلتها بعد طلبك الحالي، فما أغلقته. إذا تبي إغلاقه اكتب «إلغاء الطلب» مرة ثانية.',
  lateApprove:
    'ما أقدر أتأكد إن رسالة الاعتماد أرسلتها بعد طلبك الحالي، فما اعتمدت شي. راجع النص واكتب «اعتمد الرابط» من جديد.',
  lateChange:
    'ما أقدر أتأكد إن رسالتك أرسلتها بعد طلبك الحالي، فما غيّرت فيه شي. إذا تبي تغيّره أرسلها مرة ثانية.',
  latePick:
    'ما أقدر أتأكد إن اختيارك أرسلته بعد طلبك الحالي، فما اعتمدت شي. اكتب «عروضي» واختر من جديد.',
  lateVoided: 'هذا الطلب أقدم من إلغائك، فما فتحته. إذا تبيه أرسله مرة ثانية.',
  lateBudget:
    'ما أقدر أتأكد إن رسالة الميزانية أرسلتها بعد آخر تغيير، فما غيّرت ميزانيتك. إذا تبي تغيّرها أرسلها مرة ثانية.',
  partnerWelcome: 'أهلًا بك في شركاء تولاها، تأكدنا من رقمك.',
  codeHere: 'لا ترسل الرمز هنا ولا لأي أحد. اكتبه في صفحة الدخول اللي طلبته منها.',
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
    forwardedCard: 'I got the shop’s message. What would you like help with?',
    ask: 'What can I help with?',
    reset: 'I cleared the chat context. What would you like to do next?',
    mediaError: 'I couldn’t read the attachment. Please type your request without sensitive details.',
    retry: 'I couldn’t finish this request. I haven’t contacted anyone. Please try again.',
    draft: 'Draft only. I haven’t sent this to anyone.',
    noSearch: 'I couldn’t verify any results. Can you share more details or a preferred source?',
    sources: 'I checked these sources but couldn’t confirm the details.',
    verify: 'From public sources. Please confirm availability.',
    unavailable: 'I couldn’t complete that step. What would you like help with?',
    lateClose:
      'I cannot tell that this was sent after your current request, so nothing was cancelled. Send “Cancel request” again.',
    lateApprove:
      'I cannot tell that this was sent after your current request, so nothing was approved. Check the text and send “Approve link” again.',
    lateChange:
      'I cannot tell that this was sent after your current request, so nothing was changed. Send it again.',
    latePick:
      'I cannot tell that this was sent after your current request, so nothing was picked. Type “My quotes” and choose again.',
    lateVoided:
      'This request is older than your cancellation, so it was not opened. Send it again if you still want it.',
    lateBudget:
      'I cannot tell that this was sent after your latest change, so your budget was not changed. Send it again.',
    partnerWelcome: 'Welcome to Tawallaha partners. Your number is confirmed.',
    codeHere: 'Don’t send the code here or to anyone. Enter it on the sign-in page that asked for it.',
  },
  ur: {
    hello: 'خوش آمدید',
    intro: 'میں تولاها ہوں، واٹس ایپ پر آپ کا اے آئی معاون۔',
    search: 'میں معلومات تلاش کر کے ان کے ذرائع بھی بتا سکتا ہوں۔',
    help: 'میں سوالوں کے جواب دے سکتا ہوں، قیمتوں کا موازنہ کر سکتا ہوں، منصوبہ بنا سکتا ہوں یا پیغام لکھ سکتا ہوں۔',
    example: 'مثلاً «قریب کوئی اے سی ٹیکنیشن ڈھونڈیں» یا «میرے بجٹ میں سفر کا منصوبہ بنائیں»۔',
    limits: 'فی الحال میں کسی سے رابطہ، بکنگ یا خودکار یاد دہانی نہیں کر سکتا۔',
    media: 'لکھ کر، وائس نوٹ یا تصویر بھیجیں۔',
    forwardedCard: 'دکان کا پیغام مل گیا۔ اس بارے میں کیا مدد چاہیے؟',
    ask: 'آپ کو کس کام میں مدد چاہیے؟',
    reset: 'گفتگو کا پچھلا سیاق ہٹا دیا ہے۔ اب کیا مدد چاہیے؟',
    mediaError: 'فائل سمجھ نہیں آئی۔ ذاتی معلومات کے بغیر اپنا سوال لکھ کر بھیجیں۔',
    retry: 'درخواست مکمل نہیں ہو سکی۔ کسی سے رابطہ نہیں کیا۔ دوبارہ کوشش کریں۔',
    draft: 'یہ صرف مسودہ ہے۔ کسی کو نہیں بھیجا گیا۔',
    noSearch: 'نتائج کی تصدیق نہیں ہو سکی۔ مزید تفصیل یا کسی ذریعے کا نام بتائیں۔',
    sources: 'یہ ذرائع دیکھے، مگر تفصیلات کی تصدیق نہیں ہو سکی۔',
    verify: 'یہ معلومات عوامی ذرائع سے ہیں۔ دستیابی کی تصدیق کر لیں۔',
    unavailable: 'یہ کام مکمل نہیں ہو سکا۔ آپ کو کس چیز میں مدد چاہیے؟',
    lateClose:
      'یقین نہیں کہ یہ پیغام آپ کی موجودہ درخواست کے بعد بھیجا گیا، اس لیے کچھ منسوخ نہیں کیا۔ دوبارہ “Cancel request” بھیجیں۔',
    lateApprove:
      'یقین نہیں کہ یہ منظوری آپ کی موجودہ درخواست کے بعد بھیجی گئی، اس لیے کچھ منظور نہیں کیا۔ متن دیکھ کر دوبارہ “Approve link” بھیجیں۔',
    lateChange:
      'یقین نہیں کہ یہ پیغام آپ کی موجودہ درخواست کے بعد بھیجا گیا، اس لیے کچھ تبدیل نہیں کیا۔ دوبارہ بھیجیں۔',
    latePick:
      'یقین نہیں کہ یہ انتخاب آپ کی موجودہ درخواست کے بعد بھیجا گیا، اس لیے کچھ منتخب نہیں کیا۔ “My quotes” لکھ کر دوبارہ چنیں۔',
    lateVoided:
      'یہ درخواست آپ کی منسوخی سے پرانی ہے، اس لیے نہیں کھولی۔ اگر اب بھی چاہیے تو دوبارہ بھیجیں۔',
    lateBudget:
      'یقین نہیں کہ یہ پیغام آخری تبدیلی کے بعد بھیجا گیا، اس لیے بجٹ تبدیل نہیں کیا۔ دوبارہ بھیجیں۔',
    partnerWelcome: 'تولاها پارٹنرز میں خوش آمدید۔ آپ کے نمبر کی تصدیق ہو گئی ہے۔',
    codeHere: 'کوڈ یہاں یا کسی کو نہ بھیجیں۔ اسے اسی سائن اِن صفحے پر درج کریں جہاں سے مانگا تھا۔',
  },
  hi: {
    hello: 'नमस्ते',
    intro: 'मैं Tawallaha हूँ, WhatsApp पर आपका एआई सहायक।',
    search: 'मैं जानकारी ढूँढकर उसके स्रोत बता सकता हूँ।',
    help: 'मैं सवालों के जवाब दे सकता हूँ, विकल्पों की तुलना कर सकता हूँ, योजना बना सकता हूँ या संदेश लिख सकता हूँ।',
    example: 'जैसे “पास में एसी मैकेनिक ढूँढो” या “मेरे बजट में यात्रा की योजना बनाओ।”',
    limits: 'अभी मैं किसी से संपर्क, बुकिंग या अपने आप रिमाइंडर नहीं भेज सकता।',
    media: 'लिखकर, वॉइस नोट या फ़ोटो भेजें।',
    forwardedCard: 'दुकान का मैसेज मिला। इसमें क्या मदद चाहिए?',
    ask: 'आपको किस काम में मदद चाहिए?',
    reset: 'पिछली बातचीत का संदर्भ हटा दिया है। अब क्या करना है?',
    mediaError: 'फ़ाइल समझ नहीं आई। निजी जानकारी के बिना अपना सवाल लिखकर भेजें।',
    retry: 'काम पूरा नहीं हो पाया। किसी से संपर्क नहीं किया है। फिर कोशिश करें।',
    draft: 'यह सिर्फ़ मसौदा है। इसे किसी को नहीं भेजा गया है।',
    noSearch: 'नतीजों की पुष्टि नहीं हो पाई। थोड़ा और बताएँ या कोई स्रोत सुझाएँ।',
    sources: 'इन स्रोतों में देखा, लेकिन जानकारी की पुष्टि नहीं हो पाई।',
    verify: 'सार्वजनिक स्रोतों से मिली जानकारी। उपलब्धता की पुष्टि कर लें।',
    unavailable: 'यह काम पूरा नहीं हो पाया। आपको किस चीज़ में मदद चाहिए?',
    lateClose:
      'पक्का नहीं कि यह संदेश आपके मौजूदा अनुरोध के बाद भेजा गया, इसलिए कुछ रद्द नहीं किया। “Cancel request” दोबारा भेजें।',
    lateApprove:
      'पक्का नहीं कि यह मंज़ूरी आपके मौजूदा अनुरोध के बाद भेजी गई, इसलिए कुछ मंज़ूर नहीं किया। लिखा हुआ जाँचकर “Approve link” दोबारा भेजें।',
    lateChange: 'पक्का नहीं कि यह संदेश आपके मौजूदा अनुरोध के बाद भेजा गया, इसलिए कुछ नहीं बदला। इसे दोबारा भेजें।',
    latePick:
      'पक्का नहीं कि यह चुनाव आपके मौजूदा अनुरोध के बाद भेजा गया, इसलिए कुछ नहीं चुना। “My quotes” लिखकर फिर चुनें।',
    lateVoided: 'यह अनुरोध आपके रद्द करने से पुराना है, इसलिए नहीं खोला। अब भी चाहिए तो दोबारा भेजें।',
    lateBudget: 'पक्का नहीं कि यह संदेश आख़िरी बदलाव के बाद भेजा गया, इसलिए बजट नहीं बदला। इसे दोबारा भेजें।',
    partnerWelcome: 'तवल्लाहा पार्टनर में आपका स्वागत है। आपका नंबर पक्का हो गया है।',
    codeHere: 'कोड यहाँ या किसी को न भेजें। उसे उसी साइन-इन पेज पर डालें जहाँ से माँगा था।',
  },
  bn: {
    hello: 'স্বাগতম',
    intro: 'আমি তাওয়াল্লাহা, WhatsApp-এ আপনার এআই সহকারী।',
    search: 'আমি তথ্য খুঁজে তার সূত্র দিতে পারি।',
    help: 'প্রশ্নের উত্তর দিতে, বিকল্প তুলনা করতে, পরিকল্পনা করতে বা মেসেজ লিখতে সাহায্য করতে পারি।',
    example: 'যেমন “কাছাকাছি এসি মিস্ত্রি খুঁজে দাও” বা “আমার বাজেট অনুযায়ী ভ্রমণের পরিকল্পনা করো।”',
    limits: 'এখনও কারও সঙ্গে যোগাযোগ, বুকিং বা স্বয়ংক্রিয় রিমাইন্ডার পাঠাতে পারি না।',
    media: 'লিখে, ভয়েস নোট বা ছবি পাঠান।',
    forwardedCard: 'দোকানের বার্তাটা পেয়েছি। এ বিষয়ে কী সাহায্য দরকার?',
    ask: 'কীভাবে সাহায্য করতে পারি?',
    reset: 'আগের কথোপকথনের প্রসঙ্গ মুছে দিয়েছি। এবার কী করতে চান?',
    mediaError: 'ফাইলটি বুঝতে পারিনি। ব্যক্তিগত তথ্য বাদ দিয়ে লিখে পাঠান।',
    retry: 'অনুরোধটি সম্পন্ন হয়নি। কারও সঙ্গে যোগাযোগ করিনি। আবার চেষ্টা করুন।',
    draft: 'এটি শুধু খসড়া। কাউকে পাঠানো হয়নি।',
    noSearch: 'ফলাফল যাচাই করতে পারিনি। আরেকটু বিস্তারিত বা পছন্দের সূত্র জানাবেন?',
    sources: 'এই সূত্রগুলো দেখেছি, তবে তথ্য নিশ্চিত করতে পারিনি।',
    verify: 'প্রকাশ্য সূত্র থেকে পাওয়া তথ্য। প্রাপ্যতা নিশ্চিত করে নিন।',
    unavailable: 'কাজটি সম্পন্ন করতে পারিনি। কী সাহায্য দরকার?',
    lateClose:
      'এই বার্তাটি আপনার বর্তমান অনুরোধের পরে পাঠানো কি না নিশ্চিত নই, তাই কিছু বাতিল করিনি। আবার “Cancel request” পাঠান।',
    lateApprove:
      'এই অনুমোদন আপনার বর্তমান অনুরোধের পরে পাঠানো কি না নিশ্চিত নই, তাই কিছু অনুমোদন করিনি। লেখাটি দেখে আবার “Approve link” পাঠান।',
    lateChange:
      'এই বার্তাটি আপনার বর্তমান অনুরোধের পরে পাঠানো কি না নিশ্চিত নই, তাই কিছু বদলাইনি। আবার পাঠান।',
    latePick:
      'এই পছন্দ আপনার বর্তমান অনুরোধের পরে পাঠানো কি না নিশ্চিত নই, তাই কিছু বাছাই করিনি। “My quotes” লিখে আবার বাছুন।',
    lateVoided: 'এই অনুরোধটি আপনার বাতিলের চেয়ে পুরোনো, তাই খুলিনি। এখনও চাইলে আবার পাঠান।',
    lateBudget: 'এই বার্তাটি শেষ পরিবর্তনের পরে পাঠানো কি না নিশ্চিত নই, তাই বাজেট বদলাইনি। আবার পাঠান।',
    partnerWelcome: 'তাওয়াল্লাহা পার্টনারে স্বাগতম। আপনার নম্বর নিশ্চিত হয়েছে।',
    codeHere: 'কোডটি এখানে বা কাউকে পাঠাবেন না। যে সাইন-ইন পেজ থেকে চেয়েছিলেন, সেখানে লিখুন।',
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
  forwardedCard: 'Dukaan ka message mila. Is mein kya madad chahiye?',
  ask: 'Aapko kis kaam mein madad chahiye?',
  reset: 'Pichhli baat hata di hai. Ab kya karna hai?',
  mediaError: 'File samajh nahi aayi. Private details ke bina apna sawaal likh kar bhejein.',
  retry: 'Kaam poora nahi hua. Kisi se contact nahi kiya. Dobara koshish karein.',
  draft: 'Yeh sirf draft hai. Kisi ko nahi bheja gaya.',
  noSearch: 'Results verify nahi ho sake. Thodi aur jaankari de sakte hain?',
  sources: 'Yeh links dekhe, lekin details confirm nahi ho sakin.',
  verify: 'Public sources ke mutabiq. Availability confirm kar lein.',
  unavailable: 'Yeh kaam nahi ho saka. Aur kya madad chahiye?',
  lateClose:
    'Yeh pakka nahi ke message aap ki maujooda request ke baad bheja gaya, is liye kuch cancel nahi kiya. Dobara “Cancel request” bhejein.',
  lateApprove:
    'Yeh pakka nahi ke manzoori aap ki maujooda request ke baad bheji gayi, is liye kuch approve nahi kiya. Text dekh kar dobara “Approve link” bhejein.',
  lateChange:
    'Yeh pakka nahi ke message aap ki maujooda request ke baad bheja gaya, is liye kuch nahi badla. Dobara bhejein.',
  latePick:
    'Yeh pakka nahi ke choice aap ki maujooda request ke baad bheji gayi, is liye kuch select nahi kiya. “My quotes” likh kar dobara chunein.',
  lateVoided:
    'Yeh request aap ke cancel se purani hai, is liye nahi kholi. Ab bhi chahiye to dobara bhejein.',
  lateBudget:
    'Yeh pakka nahi ke message aakhri tabdeeli ke baad bheja gaya, is liye budget nahi badla. Dobara bhejein.',
  partnerWelcome: 'Tawallaha partners mein khush aamdeed. Aap ka number confirm ho gaya hai.',
  codeHere: 'Code yahan ya kisi ko na bhejein. Usi sign-in page par likhein jahan se manga tha.',
}
const romanBangla: typeof ar = {
  hello: 'Shagotom',
  intro: 'Ami Tawallaha, WhatsApp-e apnar AI assistant.',
  search: 'Ami web-e khuje link dite pari.',
  help: 'Proshner uttor dite, tulona korte, plan korte ba message likhte shahajjo korte pari.',
  example: 'Jemon “Kachhe AC mistri khuje dao” ba “Amar budget-e trip plan koro”.',
  limits: 'Ekhono jogajog, booking ba reminder set korte pari na.',
  media: 'Text, voice note ba chhobi pathan.',
  forwardedCard: 'Dokaner message peyechi. Ki shahajjo lagbe?',
  ask: 'Ki bhabe shahajjo korte pari?',
  reset: 'Ager kotha muche diyechi. Ebar ki korte chan?',
  mediaError: 'File bujhte parini. Byaktigoto tothyo chhara proshno likhe pathan.',
  retry: 'Kajti shesh hoyni. Karo sathe jogajog korini. Abar cheshta korun.',
  draft: 'Eta shudhu khosra. Kauke pathano hoyni.',
  noSearch: 'Folafol jachai korte parini. Ektu bistarito bolben?',
  sources: 'Ei linkgulo dekhechi, kintu tothyo nishchit korte parini.',
  verify: 'Prokashito tothyo onujayi. Pawa jabe ki na nishchit kore nin.',
  unavailable: 'Kajti holo na. Ar ki shahajjo korte pari?',
  lateClose:
    'Eta apnar bortoman request-er pore pathano kina nishchit noi, tai kichu cancel korini. Abar “Cancel request” pathan.',
  lateApprove:
    'Ei onumodon apnar bortoman request-er pore pathano kina nishchit noi, tai kichu approve korini. Lekha dekhe abar “Approve link” pathan.',
  lateChange:
    'Eta apnar bortoman request-er pore pathano kina nishchit noi, tai kichu bodlaini. Abar pathan.',
  latePick:
    'Ei bachai apnar bortoman request-er pore pathano kina nishchit noi, tai kichu select korini. “My quotes” likhe abar bachun.',
  lateVoided: 'Ei request apnar cancel-er cheye purono, tai khulini. Ekhono chaile abar pathan.',
  lateBudget:
    'Eta shesh poriborton-er pore pathano kina nishchit noi, tai budget bodlaini. Abar pathan.',
  partnerWelcome: 'Tawallaha partners-e shagotom. Apnar number confirm hoyeche.',
  codeHere: 'Code ekhane ba kauke pathaben na. Je sign-in page theke chaisilen sekhane likhun.',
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
    greeting: !question,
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
