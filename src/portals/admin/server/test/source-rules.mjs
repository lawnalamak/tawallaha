// Before a deployment: every Worker that would send to the index has a name of its own on its binding
// (`props.source`). The index cannot tell two Workers bound under one name apart, so this is what keeps them apart.
// Pure: it is given settings files as objects. A finding's explanation is for the owner, in Arabic.

/** As DOOR_SOURCE in shared/contracts/admin/events.ts. */
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
/** As PRODUCER_SOURCE there: what `props.producer`, which is optional, must look like. */
const PRODUCER = /^sr_[a-p]{24}$/

/** The Workers a file describes: itself, and each environment, which inherits no binding and no variable. */
function described({ where, config }) {
  const top = { name: config.name, account: config.account_id, services: config.services ?? [], vars: config.vars ?? {}, where }
  return [top, ...Object.entries(config.env ?? {}).map(([env, own]) => ({
    name: own.name ?? `${config.name}-${env}`, account: own.account_id ?? config.account_id,
    services: own.services ?? [], vars: own.vars ?? {}, where: `${where} (env ${env})`,
  }))]
}

/** As the reader reads ADMIN_SOURCE_CHECK: any word but `optional` is strict. */
const isStrict = ({ ADMIN_SOURCE_CHECK: check }) => check !== undefined && check !== 'optional'

/** A strict reader takes nothing without an expected name, and neither does one on a separate index. */
const needsName = (vars) => isStrict(vars) || vars.ADMIN_INDEX_NAME !== undefined

/** `ADMIN_INDEX_NAME` picks the index: files of one reader that disagree on it each show another set of records. */
function checkIndex(own, found) {
  const set = own.filter((r) => r.vars.ADMIN_INDEX_NAME !== undefined)
  const bad = set.filter((r) => typeof r.vars.ADMIN_INDEX_NAME !== 'string' || !NAME.test(r.vars.ADMIN_INDEX_NAME))
  if (bad.length) found('reject', 'index_invalid', { places: bad.map((r) => r.where) })
  else if (new Set(own.map((r) => r.vars.ADMIN_INDEX_NAME)).size > 1) found('note', 'index_differs', { places: own.map((r) => r.where) })
}

/**
 * The name each sending line must carry is said by the reader it leads to (`vars.ADMIN_SOURCE_NAME`), or to the check
 * itself (`expect`), never taken from the producer's settings. Answers how many names had nothing to be compared with.
 */
function compare(readers, workers, { expect, strict }, found) {
  let uncompared = 0
  for (const target of new Set([...workers.values()].flatMap((w) => [...w.readers]))) {
    const own = readers.filter((r) => r.name === target)
    checkIndex(own, found)
    const declaring = own.filter((r) => r.vars.ADMIN_SOURCE_NAME !== undefined)
    const good = declaring.filter((r) => NAME.test(r.vars.ADMIN_SOURCE_NAME) && typeof r.vars.ADMIN_SOURCE_NAME === 'string')
    const bad = declaring.filter((r) => !good.includes(r))
    if (bad.length) found('reject', 'expected_invalid', { places: bad.map((r) => r.where) })
    const names = new Set([...good.map((r) => r.vars.ADMIN_SOURCE_NAME), ...(expect === undefined ? [] : [expect])])
    const senders = [...workers.values()].filter((w) => w.readers.has(target))
    const lines = senders.flatMap((w) => [...w.sources]).filter(([source]) => typeof source === 'string' && NAME.test(source))

    // A strict reader holds to its own file alone: what the check was told does not reach it.
    const unnamed = own.filter((r) => r.vars.ADMIN_SOURCE_NAME === undefined && needsName(r.vars))
    if (unnamed.length || (strict && !names.size && !bad.length))
      found('reject', 'unset', { places: unnamed.length ? unnamed.map((r) => r.where) : [...own.map((r) => r.where), ...lines.flatMap(([, at]) => at)] })
    else if (!names.size) uncompared += lines.length
    else {
      const rest = own.filter((r) => r.vars.ADMIN_SOURCE_NAME === undefined)
      if (rest.length && declaring.length) found('note', 'expected_partial', { places: rest.map((r) => r.where) })
      if (rest.length && !declaring.length) found('note', 'unenforced', { places: rest.map((r) => r.where) })
    }

    if (names.size > 1) found('reject', 'expected_conflict', { places: good.map((r) => r.where) })
    if (names.size !== 1) continue
    const [expected] = names
    for (const [source, at] of lines)
      if (source !== expected)
        found('reject', 'misnamed', { places: [...at, ...good.map((r) => r.where)], suggestion: expected })
  }
  return uncompared
}

/**
 * `files`: `{ where, config }`, with no `config` for one that could not be read. `expect`: the source name stated to
 * the check. `strict`: refuse when there is no expected name to compare with.
 */
export function precheck(files, { expect, strict = false } = {}) {
  const findings = []
  const found = (level, code, extra) => findings.push({ level, code, ...extra })
  /** Each sending Worker once: the names it is bound under and where each was read. */
  const workers = new Map()
  const all = []
  for (const file of files) {
    if (!file.config) {
      found('reject', 'unreadable', { places: [file.where] })
      continue
    }
    for (const { name, account, services, vars, where } of described(file)) {
      all.push({ name, vars, where })
      for (const service of services.filter((s) => s.entrypoint === 'AdminEvents' || s.binding === 'ADMIN_EVENTS')) {
        const key = `${account ?? '?'}/${name}`
        const worker = workers.get(key) ?? { name, account, sources: new Map(), producers: new Map(), readers: new Set() }
        workers.set(key, worker)
        worker.readers.add(service.service)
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
  const uncompared = compare(all, workers, { expect, strict }, found)
  return { checked: workers.size, findings, ...(uncompared && { uncompared }) }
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
    misnamed: `${at}: props.source في سطر ADMIN_EVENTS ليس الاسم المتوقع لهذا القارئ. لا تنشر قبل التصحيح إلى: ${line(suggestion)} ` +
      `وإن كان العامل لا ينبغي أن يغذي الفهرس (وهو لا يأخذ إلا من مصدر واحد) فأزل السطر منه.`,
    unset: `${at}: لا اسم متوقع يُقارن به، وهو لازم في الفحص الصارم ومع ADMIN_INDEX_NAME. أضف إلى vars في إعداد القارئ "ADMIN_SOURCE_NAME" بالاسم الذي تقرره أنت، لا منقولًا من سطر المنتج.`,
    expected_invalid: `${at}: ADMIN_SOURCE_NAME ليس اسمًا قصيرًا بحروف صغيرة وأرقام و«-»، فسيرفض القارئ كل الأحداث. صحّحه.`,
    expected_conflict: `${at}: أكثر من اسم متوقع لقارئ واحد. وحّد ADMIN_SOURCE_NAME بين ملفاته، ومع --expect إن ذُكر.`,
    expected_partial: `${at}: ملف للقارئ بلا ADMIN_SOURCE_NAME وملف آخر يعلنه. نشر هذا الملف يلغي المقارنة وقت التشغيل.`,
    index_invalid: `${at}: ADMIN_INDEX_NAME ليس اسمًا قصيرًا بحروف صغيرة وأرقام و«-»، فلن يستعمل القارئ أي فهرس (503). صحّحه، أو احذف السطر للفهرس الأول.`,
    index_differs: `${at}: ملفات القارئ لا تتفق على ADMIN_INDEX_NAME، فنشر أحدها يبدّل الفهرس الذي تقرأ منه اللوحة. وحّد القيمة.`,
    unenforced: `${at}: الاسم المتوقع ذُكر للفحص وحده، وملف القارئ لا يعلنه، فلا يُفرض وقت التشغيل. أضف ADMIN_SOURCE_NAME إلى vars القارئ قبل نشره.`,
  }[code]
}
