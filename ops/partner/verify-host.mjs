import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
const {outputFiles} = await build({entryPoints:['server/partner/web-host.ts'],bundle:true,format:'esm',write:false})
const mf = new Miniflare({
  modules:true,script:outputFiles[0].text,compatibilityDate:'2025-12-01',
  bindings:{PARTNER_SECRET:crypto.randomUUID()},
  durableObjects:{PARTNER_PORTAL:{className:'PartnerPortal',useSQLite:true}},
  serviceBindings:{ASSETS:req=>new Response(req.headers.has('cookie')?'leak':'asset')},
  outboundService:()=>{throw new Error('unexpected network call')},
})
const origin='https://tawallaha.com'
const get=path=>mf.dispatchFetch(origin+path,{headers:{cookie:'other=private'},redirect:'manual'})
try {
  for (const path of ['/','/partners/invite','/app/','/admin/','/verified-phone','/partner/','/partners/portal/index.js'])
    assert.equal((await get(path)).status,404,path)
  for (const path of ['/partners', '/partners/', '/partners?next=https://untrusted.invalid']) {
    const start = await get(path)
    assert.equal(start.status,302)
    assert.equal(start.headers.get('location'),origin+'/partners/portal/')
    assert.equal(start.headers.get('cache-control'),'no-store')
  }
  assert.equal((await mf.dispatchFetch(origin+'/partners',{method:'POST'})).status,404)
  assert.equal((await get('/partners/portal')).status,308)
  for (const [file, type] of [['manifest.webmanifest','application/manifest+json'], ['sw.js','text/javascript']]) {
    const url = '/partners/portal/' + file
    const reply = await get(url + '?v=2')
    assert.equal(reply.status, 200)
    assert.equal(reply.headers.get('content-type'), type + '; charset=utf-8')
    assert.equal(reply.headers.get('cache-control'), 'no-store')
    assert.equal(await reply.text(), 'asset')
    assert.equal((await mf.dispatchFetch(origin + url, {method:'HEAD'})).status, 200)
    assert.equal((await mf.dispatchFetch(origin + url, {method:'POST'})).status, 404)
    assert.equal((await get(url + '.bak')).status, 404)
    assert.equal((await get('/partners/' + file)).status, 404)
  }
  const portal = await get('/partners/portal/')
  assert.equal(portal.headers.get('referrer-policy'),'strict-origin')
  assert.equal(await portal.text(),'asset')
  assert.equal((await get('/partner/v1/session')).status,200)
  const status = await get('/partner/v1/availability')
  assert.deepEqual(await status.json(), {email:false})
  assert.deepEqual(await (await get('/partner/v1/phone/availability')).json(), {enabled:false})
  for (const suffix of ['start','code','code/verify']) {
    const phone=origin+'/partner/v1/phone/'+suffix
    for (const untrusted of ['null','https://untrusted.invalid'])
      assert.equal((await mf.dispatchFetch(phone,{method:'POST',headers:{origin:untrusted}})).status,403)
    assert.equal((await mf.dispatchFetch(phone,{method:'POST',headers:{origin}})).status,503)
  }
  const start=origin+'/partner/v1/auth/email/start'
  assert.equal((await mf.dispatchFetch(start,{method:'POST'})).status,403)
  for (const untrusted of ['null', 'https://untrusted.invalid'])
    assert.equal((await mf.dispatchFetch(start,{method:'POST',headers:{origin:untrusted}})).status,403)
  assert.equal((await mf.dispatchFetch(start,{method:'POST',headers:{origin}})).status,503)
  console.log('PASS portal path isolation, anonymous session and unavailable mail')
} finally { await mf.dispose() }

// Exercise real workerd Request construction, with all external traffic intercepted.
const {outputFiles: phoneFiles} = await build({
  stdin:{contents:`
    import { remotePhone, phoneReady } from './server/partner/remote-phone'
    export default {fetch: async () => Response.json(await phoneReady(remotePhone('a'.repeat(64))))}
  `,resolveDir:process.cwd()}, bundle:true, format:'esm', write:false,
})
let probes = 0
const bridge = new Miniflare({
  modules:true, script:phoneFiles[0].text, compatibilityDate:'2025-12-01',
  outboundService:req=>{
    probes++
    assert.equal(req.url,'https://tawallaha-wa-pilot.lawnalamak.workers.dev/bridge/partner/phone/ready')
    assert.equal(req.method,'POST')
    assert.ok(req.headers.has('x-tw-auth'))
    return Response.json({ready:true})
  },
})
try {
  assert.equal(await (await bridge.dispatchFetch(origin+'/')).json(), true)
  assert.equal(probes,1)
  console.log('PASS signed phone readiness in workerd')
} finally { await bridge.dispose() }
