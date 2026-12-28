// What `wrangler deploy` would upload from a settings file, turned into a Worker of this machine's runtime. The binding
// a check runs with is then the one written in the file, read by the tool that deploys it, and not one the check
// declares itself. Dry runs only: nothing is sent, and the tool is given no account, token or way out.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { noNetwork, server } from './workerd-kit.mjs'

export function wranglerIn(folder = server + '../../../../ops/admin') {
  const home = resolve(folder, 'node_modules/wrangler')
  assert.ok(existsSync(home), `wrangler is not installed in ${folder}: npm install --no-save wrangler@<their version>`)
  return { bin: join(home, 'bin/wrangler.js'), version: async () => JSON.parse(await readFile(join(home, 'package.json'), 'utf8')).version }
}

/** Nothing of this machine's accounts, and a proxy that answers nobody: a dry run needs neither. */
const sealed = (home) => ({
  PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: home, CI: 'true', WRANGLER_SEND_METRICS: 'false',
  HTTP_PROXY: 'http://127.0.0.1:9', HTTPS_PROXY: 'http://127.0.0.1:9', NO_PROXY: 'localhost,127.0.0.1',
})

/** The upload form of `config` (a path), in the folder `out`: its code, and its settings as Miniflare names them. */
export async function upload({ bin }, config, out) {
  const file = join(out, 'upload.bin')
  const run = spawnSync(process.execPath, [bin, 'deploy', '--dry-run', '--config', config, '--outfile', file],
    { cwd: out, env: sealed(out), encoding: 'utf8', timeout: 120_000 })
  assert.equal(run.status, 0, 'wrangler refused the file:\n' + run.stdout + run.stderr)
  const bytes = await readFile(file)
  const boundary = bytes.subarray(2, bytes.indexOf('\r\n')).toString()
  const form = await new Response(bytes, { headers: { 'content-type': 'multipart/form-data; boundary=' + boundary } }).formData()
  const metadata = JSON.parse(form.get('metadata'))
  const modules = [...form.keys()].filter((key) => key !== 'metadata')
  assert.deepEqual(modules, [metadata.main_module], 'the upload is not one module')

  const worker = {
    modules: true, script: await form.get(metadata.main_module).text(), outboundService: noNetwork,
    compatibilityDate: metadata.compatibility_date, compatibilityFlags: metadata.compatibility_flags,
    durableObjects: {}, serviceBindings: {}, bindings: {},
  }
  for (const binding of metadata.bindings) {
    const { type, name } = binding
    if (type === 'service')
      worker.serviceBindings[name] = { name: binding.service, entrypoint: binding.entrypoint, ...(binding.props && { props: binding.props }) }
    else if (type === 'durable_object_namespace')
      worker.durableObjects[name] = { className: binding.class_name, useSQLite: true, ...(binding.script_name && { scriptName: binding.script_name }) }
    else if (type === 'plain_text') worker.bindings[name] = binding.text
    else if (type === 'json') worker.bindings[name] = binding.json
    // The console's static files: nothing of them is in the upload form, so a check serves its own.
    else if (type === 'assets') continue
    else assert.fail(`the upload holds a ${type} binding, which this check does not run`)
  }
  return { worker, bindings: metadata.bindings }
}
