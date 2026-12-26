// Read-only local operator view. No webhook credentials, message bodies or public admin endpoints.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const config = (name) => JSON.parse(readFileSync(join(root, name), 'utf8'))
const live = config('wrangler.tawallaha.jsonc')
const stage = config('wrangler.tawallaha-stage.jsonc')
const site = 'https://tawallaha.com'
const address = '127.0.0.1'
const port = 4328
const http = async (url, options = {}) =>
  fetch(url, { signal: AbortSignal.timeout(9000), redirect: 'error', ...options })

async function client(account, isNew = false) {
  const home = join(homedir(), 'Library/Application Support/Tawallaha/Wrangler')
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: account }
  if (isNew) Object.assign(env, { HOME: home, XDG_CONFIG_HOME: join(home, 'config') })
  const { stdout } = await promisify(execFile)(
    join(root, 'node_modules/.bin/wrangler'),
    ['auth', 'token', '--json'],
    { cwd: root, env, timeout: 15000 },
  )
  const token = JSON.parse(stdout).token
  if (!token) throw Error('No access')
  const query = async (path, body) => {
    const url =
      'https://api.cloudflare.com/client/v4/' +
      (body ? 'graphql' : 'accounts/' + account + '/workers/' + path)
    const res = await http(url, {
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body,
    })
    const data = await res.json()
    if (!res.ok || data.errors?.length) throw Error('Unavailable')
    return data.result ?? data.data
  }
  return {
    async version(script) {
      const { deployments } = await query('scripts/' + script + '/deployments')
      const version = deployments[0]?.versions.find((v) => v.percentage === 100)
      return version?.version_id.slice(0, 8) ?? null
    },
    async activity() {
      const end = Date.now()
      const data = await query(
        '',
        JSON.stringify({
          query: `query {viewer {accounts(filter:{accountTag:"${account}"}) {workersInvocationsAdaptive(limit:1000,filter:{scriptName:"${live.name}",datetime_geq:"${new Date(end - 3600000).toISOString()}",datetime_leq:"${new Date(end).toISOString()}"}) {dimensions{datetimeMinute status} sum{requests errors subrequests}}}}}`,
        }),
      )
      const rows = data.viewer.accounts[0].workersInvocationsAdaptive
      const buckets = Array(12).fill(0)
      let requests = 0,
        errors = 0
      for (const row of rows) {
        requests += row.sum.requests
        errors += row.sum.errors
        const index = 11 - Math.floor((end - Date.parse(row.dimensions.datetimeMinute)) / 300000)
        buckets[Math.max(0, Math.min(11, index))] += row.sum.requests
      }
      return { requests, errors, buckets }
    },
  }
}
const safe = (promise) => promise.catch(() => null)
async function probe(url, match, status = 200) {
  const res = await http(url)
  return res.status === status && (await res.text()).includes(match)
}
async function snapshot() {
  const old = client(live.account_id),
    fresh = client(stage.account_id, true)
  const checks = {
    home: probe(site + '/', 'class="partners-link"'),
    partners: probe(site + '/partners', live.vars.TASKS_ORIGIN + '/partners/access'),
    privacy: probe(site + '/privacy', 'حساب الشريك'),
    hook: probe(live.vars.TASKS_ORIGIN + '/webhook', '', 403),
    signup: probe(live.vars.TASKS_ORIGIN + '/partners', 'شركاء تولاها'),
    production: old.then((c) => c.version(live.name)),
    staging: fresh.then((c) => c.version(stage.name)),
    site: fresh.then((c) => c.version('tawallaha-web')),
    activity: old.then((c) => c.activity()),
  }
  const entries = await Promise.all(Object.entries(checks).map(async ([k, v]) => [k, await safe(v)]))
  return { ...Object.fromEntries(entries), at: new Date().toISOString() }
}
if (process.argv.includes('--check')) {
  console.log(JSON.stringify(await snapshot()))
} else {
  let cache,
    until = 0
  const routes = new Map([
    ['/', 'status.html'],
    ['/style.css', 'status.css'],
    ['/status.js', 'status.js'],
  ])
  const types = { '/': 'text/html', '/style.css': 'text/css', '/status.js': 'text/javascript' }
  createServer(async (req, res) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    )
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    if (
      req.method !== 'GET' ||
      req.headers.host !== address + ':' + port ||
      req.headers['sec-fetch-site'] === 'cross-site'
    ) {
      res.writeHead(403).end()
      return
    }
    if (req.url === '/status.json') {
      if (!cache || Date.now() > until) {
        until = Date.now() + 60000
        cache = safe(snapshot())
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await cache))
    } else if (routes.has(req.url)) {
      res
        .writeHead(200, { 'content-type': types[req.url] + '; charset=utf-8' })
        .end(readFileSync(new URL(routes.get(req.url), import.meta.url)))
    } else res.writeHead(404).end()
  }).listen(port, address, () => console.log('http://' + address + ':' + port))
}
