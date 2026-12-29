import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VoiceRoom } from './voice-room'

const sdp = 'v=0\r\na=fingerprint:sha-256 test\r\na=ice-ufrag:ice\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'
test('PBX needs opt in, explicit pick up and matching seat. No cross-business or cross-operator signaling', () => {
  let time = 60000
  const room = new VoiceRoom(() => time)
  const dial = { action: 'dial', partner:'pt_one', sdp }
  const go = (action:string, id?:string) => room.partner('pt_one','a',{ action, id, sdp })
  assert.equal(room.operator('owner',dial).state,'unavailable')
  assert.equal(go('ready').state, 'ready')
  assert.equal(room.operator('owner',{...dial,sdp:sdp+'m=video\r\n'}).state,'unavailable')
  const { id } = room.operator('owner', dial) as {id:string}
  assert.ok(id)
  assert.equal(room.operator('other',dial).state,'unavailable')
  assert.deepEqual(go('listen'),{state:'ring',id})
  assert.equal(room.partner('pt_two','a',{action:'accept',id}).state,'ended')
  assert.equal(room.partner('pt_one','other',{action:'accept',id}).state,'busy')
  assert.equal(go('accept',id).state,'offer')
  assert.equal(go('answer',id).state,'connecting')
  const poll = {action:'poll',id,partner:'pt_one'}
  assert.deepEqual(room.operator('other', poll),{state:'ended'})
  assert.deepEqual(room.operator('owner',poll),{state:'answer',sdp})
  const joined = {...poll, action:'connected'}
  assert.deepEqual(room.operator('owner',joined),{state:'connected',first:true})
  assert.deepEqual(room.operator('owner',joined),{state:'connected'})
  assert.equal(go('leave').state,'ended')
  assert.equal(room.operator('owner',poll).state,'unavailable')
  go('ready')
  assert.equal(room.operator('owner',dial).state,'unavailable')
  time+=61000
  assert.deepEqual(room.operator('owner',{action:'presence'}),{state:'online',ready:[]})
})
test('PBX expires missed calls and leases', () => {
  let at = 100
  const room = new VoiceRoom(() => at)
  room.partner('p','s',{ action:'ready' })
  const call = room.operator('u',{ action:'dial', partner:'p', sdp })
  assert.equal(call.state,'ring')
  at+=34000
  assert.equal(room.partner('p','s',{action:'listen'}).state,'ended')
})
