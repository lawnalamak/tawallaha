const form = document.querySelector('form')
const error = document.querySelector('#error')
const mode = form.elements.namedItem('mode')
const field = (name) => form.elements.namedItem(name)
function refresh() {
  const login = location.hash === '#login'
  mode.value = login ? 'login' : 'join'
  for (const section of document.querySelectorAll('.create')) {
    section.hidden = login
    if (section instanceof HTMLFieldSetElement) section.disabled = login
  }
  field('save').disabled = login
  for (const link of document.querySelectorAll('.switch a')) {
    if (link.hash === '#' + mode.value) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  document.querySelector('#heading').textContent = login ? 'حياك مرة ثانية' : 'سجّل نشاطك مجانًا'
  // An account saved with an address still asks for it, so sign-in must not call it optional.
  field('email').labels[0].firstChild.textContent = login
    ? 'البريد الإلكتروني (إذا سجّلت به)'
    : 'البريد الإلكتروني (اختياري)'
  document.querySelector('#help').textContent = login
    ? 'اكتب رقم واتساب النشاط المسجّل، وبريدك إذا سجّلت به. نتحقق من الرقم قبل فتح حسابك.'
    : 'نتحقق من رقمك عبر واتساب. البريد اختياري.'
  error.textContent = ''
}
window.addEventListener('hashchange', refresh)
window.addEventListener('pageshow', refresh)
refresh()
form.addEventListener('input', () => (error.textContent = ''))
form.addEventListener('submit', (e) => {
  function invalid(name, message) {
    e.preventDefault()
    error.textContent = message
    field(name).focus()
  }
  if (mode.value === 'join') {
    for (const [name, count] of [
      ['name', 32],
      ['city', 3],
      ['service', 4],
    ]) {
      const text = field(name).value.trim().replace(/ +/g, ' ')
      if (!/^[\p{L}\p{M} ]{2,32}$/u.test(text))
        return invalid(name, 'اكتب حرفين على الأقل واستخدم الحروف والمسافات فقط.')
      if (text.split(' ').length > count)
        return invalid(name, 'اختصر المدينة إلى ٣ كلمات والخدمة إلى ٤ كلمات.')
    }
  }
  const phone = field('phone')
    .value.replace(/[٠-٩۰-۹]/gu, (c) => String(c.charCodeAt(0) % 16))
    .replace(/[ ()-]/g, '')
    .replace(/^\+|^00/, '')
    .replace(/^05(\d{8})$/, '9665$1')
  if (!/^[1-9]\d{7,14}$/.test(phone) || phone === '966530999475')
    return invalid('phone', 'أدخل رقم واتساب النشاط بصيغة 05 أو مع مفتاح الدولة.')
  const email = field('email').value.trim()
  if (email && !/^[-a-z0-9._+]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email))
    return invalid('email', 'تأكد من كتابة البريد الإلكتروني كاملًا.')
})
