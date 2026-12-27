// Exercise Cloudflare's actual local storage implementation. No deployed
// resources, network providers, passwords or customer records are used.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { fileURLToPath } from 'node:url'
const { outputFiles } = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    contents: `
      import {createDurableStore} from '../../src/portals/admin/server/durable-store.ts'
      export class Directory {
        constructor(state){this.store=createDurableStore(state.storage)}
        async fetch(req) {
          const mode = new URL(req.url).pathname
          try{
            return Response.json(await this.store.transaction(async tx=>{
              if(mode==='/inc'){
                const prev=await tx.get('attempts','count')
                await tx.put('attempts','count',{count: (prev?.count??0)+1,lockedUntil:0,expiresAt:0})
              }
              if(mode==='/abort'){
                await tx.put('roles','invalid',{permissions:[]})
                throw Error('rollback')
              }
              if(mode==='/page'){
                for(let i=0;i<131;i++)await tx.put('roles',String(i),{permissions:[]})
                await tx.delete('roles','5')
                const rows=await tx.entries('roles')
                return [rows.length,new Set(rows.map(([id])=>id)).size,rows.some(([id])=>id==='5'||id==='invalid')]
              }
              if(mode==='/append')await tx.put('audit','one',{id:'one'})
              if(mode==='/remove')await tx.delete('audit','one')
              return (await tx.get('attempts','count'))?.count??0
            }))
          }catch(e){return new Response(e.message,{status:409})}
        }
      }
      export default {fetch(req,env){return env.DB.get(env.DB.idFromName('local')).fetch(req)}}
    `,
  },
  format: 'esm',
  bundle: true,
  write: false,
  platform: 'neutral',
})
const mf = new Miniflare({
  modules: true,
  script: outputFiles[0].text,
  compatibilityDate: '2025-12-01',
  durableObjects: { DB: { className: 'Directory', useSQLite: true } },
  outboundService: () => {
    throw Error('offline')
  },
})
try {
  const call = (path) => mf.dispatchFetch('https://local.invalid/' + path)
  const read = async (path) => {
    const r = await call(path)
    const text = await r.text()
    assert.equal(r.status, 200, text)
    return JSON.parse(text)
  }
  assert.equal(await (await call('abort')).text(), 'rollback')
  await Promise.all(Array.from({ length: 25 }, () => read('inc')))
  assert.equal(await read('count'), 25)
  assert.deepEqual(await read('page'), [130, 130, false])
  await read('append')
  for (const action of ['append', 'remove'])
    assert.equal(await (await call(action)).text(), 'audit is append-only')
  console.log('PASS rollback, concurrent updates, paging, deletes, append-only audit')
} finally {
  await mf.dispose()
}

// The server's own contract for any AdminStore (server/test/store-contract.ts), run inside workerd against
// real SQLite-backed storage: one fresh object per case. `node:test` is swapped for a list the object can run.
const contract = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL('.', import.meta.url)),
    contents: `
      import {cases} from 'node:test'
      import {createDurableStore} from '../../src/portals/admin/server/durable-store.ts'
      import {storeContract} from '../../src/portals/admin/server/test/store-contract.ts'
      export class Directory {
        constructor(state){this.storage=state.storage}
        async fetch(req) {
          const first = cases.length
          storeContract('durable', () => createDurableStore(this.storage))
          const mine = cases.splice(first)
          const i = Number(new URL(req.url).pathname.slice(1))
          try { await mine[i].run() } catch(e) { return Response.json({count: mine.length, name: mine[i].name, error: String(e.message)}) }
          return Response.json({count: mine.length, name: mine[i].name})
        }
      }
      export default {fetch(req,env){return env.DB.get(env.DB.idFromName(new URL(req.url).pathname)).fetch(req)}}
    `,
  },
  format: 'esm',
  bundle: true,
  write: false,
  platform: 'neutral',
  external: ['node:assert/strict'],
  plugins: [
    {
      name: 'node-test-list',
      setup(b) {
        b.onResolve({ filter: /^node:test$/ }, () => ({ path: 'list', namespace: 'list' }))
        b.onLoad({ filter: /.*/, namespace: 'list' }, () => ({
          contents: 'export const cases = []; export const test = (name, run) => cases.push({ name, run })',
        }))
      },
    },
  ],
})
const runner = new Miniflare({
  modules: true,
  script: contract.outputFiles[0].text,
  compatibilityDate: '2025-12-01',
  compatibilityFlags: ['nodejs_compat'],
  durableObjects: { DB: { className: 'Directory', useSQLite: true } },
  outboundService: () => {
    throw Error('offline')
  },
})
try {
  const failed = []
  let count = 1
  for (let i = 0; i < count; i++) {
    const reply = await runner.dispatchFetch('https://local.invalid/' + i)
    const text = await reply.text()
    assert.equal(reply.status, 200, text)
    const result = JSON.parse(text)
    count = result.count
    console.log(result.error ? 'FAIL' : 'PASS', result.name, result.error ?? '')
    if (result.error) failed.push(result.name)
  }
  assert.ok(count >= 3, 'the contract has no cases')
  assert.deepEqual(failed, [])
} finally {
  await runner.dispose()
}
