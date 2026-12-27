// What the settings of the console, its reader and the WhatsApp source must say in Tawallaha's staging account, by
// the read contract (TA-15) and the least-access binding (TA-16, docs/portals/admin/SOURCE_BINDING.md). Pure: it is
// given the three files as objects and answers with findings. `reject`: the file must not be deployed as it is.
// `missing`: the link is not there yet. A value from a file is never put in a finding.

/** The account that holds the console, the site's portals and `tawallaha-wa-stage`. */
export const STAGING_ACCOUNT = '15df3367034fd88059caf04758714436'

const READER = 'tawallaha-admin-read'
/** As DOOR_SOURCE in shared/contracts/admin/events.ts. */
const isName = (value) => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value)
/** What the event source feeds; anything else would need the chat storage, or does not exist. */
const SERVED = ['requests', 'users']
/** Everything an admin Worker's file may hold. A key not here may give it more than it should have. */
const ALLOWED = [
  'name', 'account_id', 'main', 'compatibility_date', 'compatibility_flags', 'workers_dev', 'preview_urls',
  'observability', 'durable_objects', 'migrations',
]
const EXPECTED = {
  console: {
    main: 'src/portals/admin/server/host.ts', also: ['assets', 'routes', 'services', 'vars'],
    object: { name: 'ADMIN_IDENTITY', class_name: 'AdminIdentity' },
  },
  reader: { main: 'server/directory-worker.ts', also: ['services', 'vars'], object: { name: 'ADMIN_INDEX', class_name: 'AdminIndex' } },
}

export function judge({ console: site, reader, source }, { account = STAGING_ACCOUNT } = {}) {
  const found = []
  const reject = (where, what) => found.push({ level: 'reject', where, what })
  const missing = (where, what) => found.push({ level: 'missing', where, what })

  for (const [where, file] of Object.entries({ console: site, reader, source })) {
    if (!file.account_id) missing(where, 'no account_id, so where it would deploy cannot be checked')
    else if (file.account_id !== account) reject(where, 'deploys to another account than staging')
  }

  for (const [where, file] of Object.entries({ console: site, reader })) {
    const expected = EXPECTED[where]
    for (const key of Object.keys(file))
      if (![...ALLOWED, ...expected.also].includes(key)) reject(where, `${key} is not part of the contract's settings`)
    if (file.main !== expected.main) reject(where, `main is not ${expected.main}`)
    for (const key of ['workers_dev', 'preview_urls'])
      if (file[key] !== false) reject(where, `${key} is not false: it may get a public address`)
    if (file.observability?.enabled !== false) reject(where, 'observability is not off')
    if (!file.compatibility_flags?.includes('nodejs_compat')) missing(where, 'compatibility flag nodejs_compat')

    const objects = file.durable_objects?.bindings ?? []
    for (const binding of objects) {
      const own = binding.name === expected.object.name && binding.class_name === expected.object.class_name
      if (!own || binding.script_name !== undefined)
        reject(where, `the Durable Object binding ${binding.name} reaches beyond its own storage`)
    }
    if (!objects.some((b) => b.name === expected.object.name)) missing(where, `the ${expected.object.name} binding`)
  }

  if (reader.name !== READER) reject('reader', `name is not ${READER}, which the bindings ask for`)
  if (!reader.migrations?.some((m) => m.new_sqlite_classes?.includes('AdminIndex')))
    missing('reader', 'the migration that creates the storage of AdminIndex')

  /** The one door each may hold into the reader, and nothing besides. */
  const door = (where, file, binding, entrypoint) => {
    const services = file.services ?? []
    for (const service of services) {
      if (service.binding !== binding) {
        // The source has bindings of its own; what concerns us is one more way into the reader.
        if (where !== 'source' || service.service === READER)
          reject(where, `the service binding ${service.binding} is one the contract does not give`)
      } else if (service.service !== READER || service.entrypoint !== entrypoint)
        reject(where, `${binding} must lead to ${READER}, entrypoint ${entrypoint}`)
    }
    if (!services.some((s) => s.binding === binding)) missing(where, `the ${binding} service binding`)
  }
  // The reader calls no one.
  for (const service of reader.services ?? []) reject('reader', `the service binding ${service.binding} is one the contract does not give`)
  door('console', site, 'ADMIN_SOURCE', 'AdminRead')
  door('source', source, 'ADMIN_EVENTS', 'AdminEvents')
  // The index pins the first source it takes and refuses one with no identity (source-identity.test.ts).
  const events = source.services?.find((s) => s.binding === 'ADMIN_EVENTS')
  if (events) {
    const name = events.props?.source
    const expected = reader.vars?.ADMIN_SOURCE_NAME
    if (name === undefined) missing('source', 'props.source on the ADMIN_EVENTS binding: the index takes nothing from an unnamed source')
    else if (!isName(name)) reject('source', 'props.source is not a short name in small letters, digits and hyphens')
    else if (isName(expected) && name !== expected) reject('source', 'props.source is not the name the reader expects (ADMIN_SOURCE_NAME)')
    // Optional until the reader is strict: it then takes nothing from a producer the binding does not declare.
    const producer = events.props?.producer
    if (producer === undefined) {
      if (reader.vars?.ADMIN_SOURCE_CHECK === 'strict')
        missing('source', 'props.producer on the ADMIN_EVENTS binding: the strict reader takes nothing from an undeclared producer')
    } else if (typeof producer !== 'string' || !/^sr_[a-p]{24}$/.test(producer))
      reject('source', 'props.producer is not sr_ and 24 letters from a to p')
  }

  if (source.vars?.ADMIN_ID_KEY !== undefined) reject('source', 'ADMIN_ID_KEY belongs in the secret store, not in a file')
  for (const [key, value] of Object.entries(reader.vars ?? {}))
    if (key === 'ADMIN_SOURCE_NAME' || key === 'ADMIN_INDEX_NAME') {
      if (!isName(value)) reject('reader', `${key} is not a short name in small letters, digits and hyphens`)
    } else if (key !== 'ADMIN_SOURCE_CHECK') reject('reader', `vars.${key} is not one the reader takes from a file`)
    else if (value !== 'optional' && value !== 'strict') reject('reader', 'ADMIN_SOURCE_CHECK is neither optional nor strict')
  if (reader.vars?.ADMIN_SOURCE_CHECK === 'strict' && reader.vars.ADMIN_SOURCE_NAME === undefined)
    missing('reader', 'ADMIN_SOURCE_NAME: the strict reader takes nothing while it declares no expected name')
  else if (reader.vars?.ADMIN_INDEX_NAME !== undefined && reader.vars.ADMIN_SOURCE_NAME === undefined)
    missing('reader', 'ADMIN_SOURCE_NAME: a separate index takes nothing while the reader declares no expected name')
  for (const key of Object.keys(site.vars ?? {}))
    if (key !== 'ADMIN_SOURCE_SERVES') reject('console', `the variable ${key} belongs in the secret store, not in a file`)
  const serves = String(site.vars?.ADMIN_SOURCE_SERVES ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!serves.length) missing('console', 'ADMIN_SOURCE_SERVES')
  else {
    for (const name of serves) if (!SERVED.includes(name)) reject('console', `ADMIN_SOURCE_SERVES asks for ${name}`)
    for (const name of SERVED) if (!serves.includes(name)) missing('console', `ADMIN_SOURCE_SERVES does not name ${name}`)
  }
  return found
}

/** `wrangler.jsonc` as wrangler reads it: comments and trailing commas go, and text in quotes is left as it is. */
export function parseJsonc(text) {
  const bare = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, quoted) => quoted ?? '')
  return JSON.parse(bare.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[\]}])/g, (_, quoted) => quoted ?? ''))
}
