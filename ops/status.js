const labels = {
  home: 'الرئيسية',
  partners: 'بوابة الشركاء',
  privacy: 'الخصوصية',
  signup: 'صفحة استقبال الطلبات',
  hook: 'رفض طلب واتساب غير موثّق',
}
const versions = { site: 'الموقع المستقل', production: 'خادم واتساب الحالي', staging: 'الخادم المعزول' }
const el = (id) => document.getElementById(id)
function show(data) {
  const stats = data?.activity
  el('time').textContent = data
    ? 'آخر فحص ' +
      new Date(data.at).toLocaleTimeString('ar-SA', { timeZone: 'Asia/Riyadh' }) +
      ' بتوقيت الرياض'
    : 'تعذّر تحديث البيانات'
  el('total').textContent = stats?.requests ?? '—'
  el('errors').textContent = stats?.errors ?? '—'
  el('ratio').textContent = data
    ? Object.keys(labels).filter((k) => data[k] === true).length + ' / ' + Object.keys(labels).length
    : '—'
  el('chart').replaceChildren()
  for (const n of stats?.buckets ?? []) {
    const bar = document.createElement('div')
    bar.className = 'bar'
    const fill = document.createElement('i')
    fill.style.height = (70 * n) / Math.max(1, ...stats.buckets) + 'px'
    bar.append(String(n), fill)
    bar.style.gridTemplateRows = '1fr auto'
    el('chart').append(bar)
  }
  for (const [id, items] of Object.entries({ checks: labels, versions })) {
    el(id).replaceChildren()
    for (const [k, label] of Object.entries(items)) {
      const row = document.createElement('li')
      const result = document.createElement(id === 'checks' ? 'span' : 'code')
      const val = data?.[k]
      result.textContent =
        val == null ? 'غير متاح' : val === true ? 'نجح' : val === false ? 'راجع الخدمة' : val
      if (val === true) result.className = 'ok'
      row.append(label, result)
      el(id).append(row)
    }
  }
}
async function refresh() {
  if (document.hidden || loading) return
  loading = true
  try {
    show(await (await fetch('/status.json')).json())
  } catch {
    show(null)
  }
  loading = false
}
let loading = false
document.addEventListener('visibilitychange', refresh)
setInterval(refresh, 60000)
refresh()
