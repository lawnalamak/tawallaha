import { readFile, readdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const root = new URL('../../release/tawallaha-independent/', import.meta.url)
const todo = (await readdir(root, { recursive: true, withFileTypes: true })).filter(
  (f) => f.isFile() && f.name !== '_headers',
)
let errors = 0
async function check() {
  while (todo.length) {
    const f = todo.pop()
    const path = f.parentPath + '/' + f.name
    const url = path
      .slice(decodeURIComponent(root.pathname).length)
      .replace(/^\//, '')
      .replace(/^index.html$/, '')
      .replace(/\.html$/, '')
    const response = await fetch('https://tawallaha.com/' + url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    })
    const local = await readFile(path)
    const match = response.ok && local.equals(Buffer.from(await response.arrayBuffer()))
    if (!match) {
      console.log('mismatch', url, response.status)
      errors++
    }
  }
}
console.log('Checking', todo.length, 'public files')
await Promise.all([check(), check(), check()])
assert.equal(errors, 0, 'Do not replace any public files')
console.log('PASS public content matches')
