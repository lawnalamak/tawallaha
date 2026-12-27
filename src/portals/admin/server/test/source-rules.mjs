// Before a deployment: every Worker that would send to the index has a name of its own on its binding
// (`props.source`). The index cannot tell two Workers bound under one name apart, so this is what keeps them apart.
// Pure: it is given settings files as objects. A finding's explanation is for the owner, in Arabic.

/** As DOOR_SOURCE in shared/contracts/admin/events.ts. */
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
/** As PRODUCER_SOURCE there: what `props.producer`, which is optional, must look like. */
const PRODUCER = /^sr_[a-p]{24}$/

/** The Workers a file describes: itself, and each environment, which inherits no binding. */
function described({ where, config }) {
  const top = { name: config.name, account: config.account_id, services: config.services ?? [], where }
  return [top, ...Object.entries(config.env ?? {}).map(([env, own]) => ({
    name: own.name ?? `${config.name}-${env}`, account: own.account_id ?? config.account_id,
    services: own.services ?? [], where: `${where} (env ${env})`,
  }))]
}

/** `files`: `{ where, config }`, with no `config` for one that could not be read. */
export function precheck(files) {
  const findings = []
  const found = (level, code, extra) => findings.push({ level, code, ...extra })
  /** Each sending Worker once: the names it is bound under and where each was read. */
  const workers = new Map()
  for (const file of files) {
    if (!file.config) {
      found('reject', 'unreadable', { places: [file.where] })
      continue
    }
    for (const { name, account, services, where } of described(file)) {
      for (const service of services.filter((s) => s.entrypoint === 'AdminEvents' || s.binding === 'ADMIN_EVENTS')) {
        const key = `${account ?? '?'}/${name}`
        const worker = workers.get(key) ?? { name, account, sources: new Map(), producers: new Map() }
        workers.set(key, worker)
        for (const [values, value] of [[worker.sources, service.props?.source], [worker.producers, service.props?.producer]])
          values.set(value, [...(values.get(value) ?? []), where])
      }
    }
  }

  const named = new Map()
  const declared = new Map()
  for (const worker of workers.values()) {
    const places = [...worker.sources.values()].flat()
    if (!worker.account) found('reject', 'account_unknown', { places, name: worker.name })
    for (const [source, at] of worker.sources) {
      if (source === undefined || source === '') found('reject', 'missing', { places: at, suggestion: worker.name })
      else if (typeof source !== 'string' || !NAME.test(source)) found('reject', 'invalid', { places: at, suggestion: worker.name })
      else named.set(source, [...(named.get(source) ?? []), { worker, at }])
    }
    if (worker.sources.size > 1) found('note', 'two_names', { places, name: worker.name })
    for (const [producer, at] of worker.producers) {
      if (producer === undefined) continue
      if (typeof producer !== 'string' || !PRODUCER.test(producer)) found('reject', 'producer_invalid', { places: at, name: worker.name })
      else declared.set(producer, [...(declared.get(producer) ?? []), { at }])
    }
    if (worker.producers.size > 1) found('note', 'two_producers', { places, name: worker.name })
  }
  // An identity comes from a Worker's own storage and key, so two Workers cannot truly share one.
  for (const users of declared.values())
    if (users.length > 1) found('reject', 'producer_duplicate', { places: users.flatMap((u) => u.at) })
  for (const [source, users] of named) {
    if (users.length < 2) continue
    const last = users.at(-1).worker
    // The account's first letters are enough to tell two apart.
    const suggestion = users.every((u) => u.worker.name === last.name) ? `${last.name}-${String(last.account).slice(0, 4)}` : last.name
    found('reject', 'duplicate', { places: users.flatMap((u) => u.at), source, suggestion: suggestion === source ? `${source}-2` : suggestion })
  }
  return { checked: workers.size, findings }
}

const line = (value) => `"props": { "source": "${value}" }`
export function explain({ code, places, source, suggestion, name }) {
  const at = places.join('، ')
  return {
    unreadable: `${at}: تعذرت قراءة الملف، فلا يُعرف ما يربطه. صحّحه بصيغة wrangler.jsonc ثم أعد الفحص.`,
    account_unknown: `${at}: ملف العامل ${name} بلا account_id، فلا يُفرَّق بينه وبين نسخة منه في حساب آخر. أضف account_id ثم أعد الفحص.`,
    missing: `${at}: سطر ADMIN_EVENTS بلا props.source، فلن يُستورد من هذا العامل شيء. أضف إليه: ${line(suggestion)}`,
    invalid: `${at}: قيمة props.source ليست اسمًا قصيرًا بحروف صغيرة وأرقام و«-». استبدلها، مثلًا: ${line(suggestion)}`,
    duplicate: `${at}: القيمة "${source}" مكررة بين عاملين. الفهرس يعدّهما مصدرًا واحدًا، فيتكرر الأشخاص ولا يُرفض شيء. ` +
      `اجعل لكل عامل قيمة خاصة: غيّر قيمة الذي لم تُستورد منه أحداث بعد (مثلًا: ${line(suggestion)})، ولا تغيّر قيمة الذي يغذي الفهرس، وإلا توقف استيراده.`,
    two_names: `${at}: العامل ${name} له أكثر من قيمة. نشر الملف الآخر يوقف الاستيراد منه. وحّد القيمة.`,
    producer_invalid: `${at}: قيمة props.producer للعامل ${name} ليست بالصيغة sr_ ثم 24 حرفًا من a إلى p، فسيرفض القارئ كل أحداثه. صحّحها أو احذف props.producer.`,
    producer_duplicate: `${at}: هوية منتج واحدة في props.producer لعاملين. هوية المنتج من تخزينه ومفتاحه فلا يشترك فيها عاملان، فالسطر منسوخ. احذف props.producer من العامل الذي لم تُعلن له أصلًا.`,
    two_producers: `${at}: العامل ${name} تختلف props.producer بين ملفاته. نشر الملف الآخر يغيّر التحقق منه. وحّد القيمة.`,
  }[code]
}
