// رقم تولاها العام بعد تفعيل الخدمة، بالصيغة الدولية دون علامة + أو مسافات.
const whatsappNumber = ''

if (/^[1-9]\d{7,14}$/.test(whatsappNumber)) {
  const link = document.querySelector('[data-action]')
  link.href = 'https://wa.me/' + whatsappNumber
  link.querySelector('span').textContent = 'ابدأ على واتساب'
  link.querySelector('use').setAttribute('href', '#whatsapp')
  document.querySelector('[data-soon]').remove()
  document.querySelector('[data-status]').textContent =
    'اضغط «ابدأ على واتساب» وأرسل طلبك من رقمك مباشرة. ما تحتاج تحمّل تطبيق إضافي.'
}

const menu = document.querySelector('.menu')
const nav = document.querySelector('nav')
function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open))
  nav.classList.toggle('open', open)
}
menu.addEventListener('click', () => setMenu(!nav.classList.contains('open')))
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target)) setMenu(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && nav.classList.contains('open')) {
    setMenu(false)
    menu.focus()
  }
})
function highlight() {
  for (const a of nav.querySelectorAll('a')) {
    if (a.hash === (location.hash || '#top')) a.setAttribute('aria-current', 'location')
    else a.removeAttribute('aria-current')
  }
}
window.addEventListener('hashchange', highlight)
highlight()

const request = document.querySelector('.request')
const revision = document.querySelector('#revision')
const answer = document.querySelector('#answer')
const reason = document.querySelector('#reason')
const followUp = document.querySelector('#follow-up')
const change = document.querySelector('.change')

const examples = [
  {
    request: request.textContent,
    revision: revision.textContent,
    initial: [answer.textContent, reason.textContent, followUp.textContent],
    revised: [
      'نقدر نلحقها الثلاثاء',
      'موعد الورشة الأولى صار متأخر. ورشة ثانية تقدر ترجّع الكرسي الثلاثاء قبل ٦ بـ١١٠ ريال شامل التوصيل. رقمك ما شاركته مع أحد.',
      'الفرق ٢٠ ريال. يناسبك أحجز الثانية؟',
    ],
  },
  {
    request: '«عندي ضيوف الليلة في جدة. اسأل المخابز عن كيكة تكفي ١٢ شخص وتوصل قبل ٨.»',
    revision: 'زادوا الضيوف وصاروا ٢٠',
    initial: [
      'الكيكة توصل الساعة ٧',
      'مخبز قريب أكد إن عنده كيكة شوكولاتة تكفي ١٢ شخص بـ١٣٠ ريال مع التوصيل. المخبز الثاني ما يقدر يوصّل قبل ٩.',
      'أعتمد لك الشوكولاتة؟',
    ],
    revised: [
      'كيكتين بنفس التوصيلة',
      'الكيكة الكبيرة تحتاج ساعتين زيادة. المخبز يقدر يضيف كيكة فانيلا تكفي ٨ أشخاص. المجموع ٢١٠ ريالات والموعد باقي ٧.',
      'أطلب الثنتين أو أشوف بديل؟',
    ],
  },
  {
    request: '«أبي شقة في الخبر قريبة من دوامي بالكورنيش، بحدود ٣٦ ألف بالسنة. قارن لي هالإعلانين.»',
    revision: 'خلّ الأولوية للموقف الخاص',
    initial: [
      'الأقرب على بُعد ٥ دقايق',
      'حسب الإعلان، الأولى بـ٣٥ ألف في السنة وتبعد ٥ دقايق بالسيارة. الثانية بـ٣٣ ألف وتبعد ربع ساعة.',
      'أستفسر لك عن توفر الأولى؟',
    ],
    revised: [
      'الثانية فيها موقف خاص',
      'الموقف مذكور ضمن الإيجار في الإعلان الثاني. الأولى مواقفها مشتركة. الثانية أوفر بألفين، لكن مشوارك يزيد ١٠ دقايق.',
      'أسأل عن موعد لمعاينة الثانية؟',
    ],
  },
  {
    request: '«قارن لي العرضين لتجهيز ركن القهوة بالمكتب. أبي أعرف كم أدفع مع التركيب.»',
    revision: 'عندنا فنّي يركّبها',
    initial: [
      'الثاني أوفر بـ١٠ ريالات',
      'الأول بـ٤٠٠ ريال ومع التركيب يصير ٤٦٠. الثاني بـ٤٥٠ ريال شامل التركيب. التوصيل مجاني في العرضين.',
      'أشيّك على مدة الضمان؟',
    ],
    revised: [
      'الأول صار أوفر بـ٥٠ ريال',
      'بعد استبعاد التركيب تدفع ٤٠٠ ريال للأول. الثاني سعره ثابت حتى لو ركّبتها بنفسك.',
      'أتأكد لك إذا تركيب فنّيكم يؤثّر على الضمان؟',
    ],
  },
  {
    request: '«ذكّرني أستلم ثوب العيد من الخياط يوم الاثنين الساعة ٥ العصر، نبّهني قبلها بنص ساعة.»',
    revision: 'الخياط أجّلها لبكرة بنفس الوقت',
    initial: [
      'التنبيه الاثنين ٤ ونص',
      'موعد استلام الثوب الاثنين الساعة ٥ العصر. يوصلك التذكير في نفس المحادثة قبلها بنص ساعة.',
      'تقدر تعدّل الموعد برسالة.',
    ],
    revised: [
      'تقصد الثلاثاء أو بكرة من اليوم؟',
      'بخلي التنبيه الأول مثل ما هو لين تحدد اليوم. إذا تأكدنا، أنقل التذكير للساعة ٤ ونص في اليوم الجديد.',
      'وش تاريخ الاستلام الجديد؟',
    ],
  },
]
let current = 0
const digits = new Intl.NumberFormat('ar-SA-u-nu-arab')

function showPlan(revised) {
  const example = examples[current]
  change.setAttribute('aria-pressed', String(revised))
  document.querySelector('#phase').textContent = revised ? 'بعد تعديلك' : 'خلاصة تولاها'
  const [title, details, question] = revised ? example.revised : example.initial
  answer.textContent = title
  reason.textContent = details
  followUp.textContent = question
}
change.addEventListener('click', () => showPlan(change.getAttribute('aria-pressed') !== 'true'))
document.querySelectorAll('.controls button').forEach((button, i) => {
  button.addEventListener('click', () => {
    current = (current + (i ? 1 : -1) + examples.length) % examples.length
    request.textContent = examples[current].request
    revision.textContent = examples[current].revision
    document.querySelector('#count').textContent =
      digits.format(current + 1) + ' من ' + digits.format(examples.length)
    showPlan(false)
  })
})

const dialog = document.querySelector('dialog')
const input = dialog.querySelector('input')
const copy = document.querySelector('#copy')
const result = document.querySelector('#copy-result')
const local = ['localhost', '127.0.0.1', '[::1]', ''].includes(location.hostname)
document.querySelector('.share').addEventListener('click', async () => {
  const url = new URL('./', location.href).href
  if (!local && navigator.share) {
    try {
      await navigator.share({ title: 'تولّاها', text: 'كمّل يومك، وحنا نتولّاها.', url })
      return
    } catch (e) {
      if (e.name === 'AbortError') return
    }
  }
  input.value = url
  result.textContent = ''
  document.querySelector('#share-description').textContent = local
    ? 'هذا رابط معاينة محلي يفتح على جهازك فقط. بعد النشر تقدر تشارك الرابط العام.'
    : 'انسخ الرابط وشاركه مع اللي تحب.'
  dialog.showModal()
})
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(input.value)
    result.textContent = 'تم نسخ الرابط'
  } catch {
    input.focus()
    input.select()
    result.textContent = 'حدّدنا الرابط لك، انسخه من القائمة.'
  }
})
