/** The five languages of the individuals app and the WhatsApp producer, and how a stored record is matched to one. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LANGUAGES, languageLabel, matchesLanguage } from '../../../../../shared/contracts/admin/index.js'
import { runQuery } from '../../src/api/query.js'
import { letters, setup, T } from './index-harness.js'

test('there are five, named as the individuals app names them', () => {
  assert.deepEqual(Object.entries(LANGUAGES), [['ar', 'العربية'], ['en', 'English'], ['ur', 'اردو'], ['hi', 'हिन्दी'], ['bn', 'বাংলা']])
})

test('a stored value belongs to its language whatever its script, region or older name', () => {
  for (const [stored, code] of [
    ['bn', 'bn'], ['bn-Latn', 'bn'], ['bn-BD', 'bn'], ['বাংলা', 'bn'], ['hi-Latn', 'hi'], ['ur-Latn', 'ur'], ['ar-SA', 'ar'],
    ['العربية', 'ar'], ['English', 'en'], ['en-GB', 'en'], ['اردو', 'ur'], ['हिन्दी', 'hi'],
  ]) {
    assert.ok(matchesLanguage(stored, code!), `${stored} is ${code}`)
    for (const other of Object.keys(LANGUAGES)) if (other !== code) assert.ok(!matchesLanguage(stored, other), `${stored} is not ${other}`)
  }
  // Nothing outside the five is taken for one of them.
  for (const stored of ['tl', 'Tagalog', 'fr', 'ber', 'arc', 'bnx', '', undefined])
    for (const code of Object.keys(LANGUAGES)) assert.ok(!matchesLanguage(stored, code), `${stored} is not ${code}`)
})

test('an older view that asks by name, or by a full tag, still finds what it did', () => {
  assert.ok(matchesLanguage('ar', 'العربية'))
  assert.ok(matchesLanguage('Tagalog', 'Tagalog'))
  assert.ok(matchesLanguage('bn-Latn', 'bn-Latn'))
  assert.ok(!matchesLanguage('bn', 'bn-Latn'))
})

test('a label names the language, keeps the Latin script visible, and leaves the unknown as it is', () => {
  assert.deepEqual(
    ['bn', 'bn-Latn', 'ar-SA', 'العربية', 'Tagalog', 'fr'].map(languageLabel),
    ['বাংলা', 'বাংলা (Latn)', 'العربية', 'العربية', 'Tagalog', 'fr'])
})

const stored = ['bn', 'bn-Latn', 'বাংলা', 'ar', 'ar-SA', 'العربية', 'hi-Latn', 'Tagalog']
const rows = stored.map((language, i) => ({ id: `U-${i}`, language }))

test('a list held whole is filtered by language, and its records are answered as they are', () => {
  const by = (language: string) => runQuery(rows, { filters: { language } }, []).rows.map((r) => r.language)
  assert.deepEqual(by('bn'), ['bn', 'bn-Latn', 'বাংলা'])
  assert.deepEqual(by('ar'), ['ar', 'ar-SA', 'العربية'])
  assert.deepEqual(by('bn,hi'), ['bn', 'bn-Latn', 'বাংলা', 'hi-Latn'])
  assert.deepEqual(rows.map((r) => r.language), stored)
})

test('the index matches the tags a producer sends, and answers them unchanged', async () => {
  const index = setup()
  // The index takes tags only: a display name never reaches it.
  const tags = ['bn', 'bn-Latn', 'ar', 'ar-SA', 'hi-Latn', 'ur', 'en-GB', 'tl']
  await index.feed(tags.map((language, i) => ({ type: 'upsert', resource: 'users', version: T, record: { id: `us_${letters(i)}`, language, createdAt: T - 1000 + i } })))
  const by = async (language: string) => (await index.rows('users', { filters: { language }, dir: 'asc' })).map((r) => r.language)
  assert.deepEqual(await by('bn'), ['bn', 'bn-Latn'])
  assert.deepEqual(await by('ar'), ['ar', 'ar-SA'])
  assert.deepEqual(await by('en'), ['en-GB'])
  assert.deepEqual(await by('hi'), ['hi-Latn'])
  assert.deepEqual(await by('ur'), ['ur'])
  assert.deepEqual((await index.rows('users', { dir: 'asc' })).map((r) => r.language), tags)
})
