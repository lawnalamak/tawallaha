import assert from 'node:assert/strict'
import test from 'node:test'
import { overview } from '../../server/personal/admin-read.js'
import { emptyState } from '../../server/personal/state.js'
import host from '../../server/personal/worker.js'

test('read model strips account identity, request text and review traffic', async () => {
  const profile = { id: 'private-id', identity: 'private-account', name: 'private-name', phoneMasked: '•••• 0123', city: 'الجبيل' }
  const state = emptyState()
  state.requests.push({ id: 'private-ref', status: 'completed', title: 'private-title',
    detail: 'private-detail', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as never)
  assert.equal(await overview({ ...profile, reviewer: true }, state), null)
  const result = await overview(profile, state)
  assert.equal(result?.user.city, 'الجبيل')
  assert.equal(result?.user.phone, '•••• 0123')
  assert.equal(result?.requests[0]?.status, 'completed')
  assert.doesNotMatch(JSON.stringify(result), /private-/)
  assert.equal((await host.fetch(new Request('https://tawallaha.com/admin-activity'), {} as never)).status, 404)
})

import { PersonalGate } from '../../server/personal/gate.js'
import { remember, activity } from '../../server/personal/admin-read.js'
import type { Env, Storage, DoState } from '../../server/personal/env.js'
test('directory outlives recent list, remains masked and removes forgotten accounts',async () => {
  const db = new Map<string,unknown>()
  const storage = {
    get:async(k:string) => db.get(k), put:async(k:string,v:unknown) => {db.set(k,v)},
    delete:async(k:string) => db.delete(k), setAlarm:async()=>{},deleteAll:async()=>db.clear(),
    list:async({prefix}:{prefix:string}) => new Map([...db].filter(([k]) => k.startsWith(prefix))),
  } as unknown as Storage
  const g = new PersonalGate({storage} as DoState)
  const profile = {id:'private-account', name:'private-name', identity:'private-secret', phoneMasked:'•••• 0123', city:'الجبيل'}
  const env = {GATES:{idFromName:(s:string)=>s,get:()=>g}} as unknown as Env
  const state = emptyState()
  await remember(env,profile,state)
  db.set('recent',[])
  await g.alarm()
  await g.alarm()
  const record = await (await activity(env)).json() as { directory:{city:string}[]; rows:unknown[] }
  assert.equal(record.directory[0]?.city,'الجبيل')
  assert.equal(record.rows.length,0)
  assert.doesNotMatch(JSON.stringify(record),/private-/)
  await remember(env,profile,state,true)
  assert.equal((await (await activity(env)).json() as {directory:unknown[]}).directory.length,0)
})
