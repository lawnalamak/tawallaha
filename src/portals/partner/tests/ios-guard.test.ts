/** A store build of the iOS app must not carry the made-up preview data. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ios = fileURLToPath(new URL('../mobile/ios/App/', import.meta.url))

/** Run the build step as Xcode would, on a project holding the given kind of web files. */
function build(configuration: string, flavor: string | null) {
  const project = mkdtempSync(join(tmpdir(), 'ios-guard-'))
  mkdirSync(join(project, 'App/public'), { recursive: true })
  if (flavor) writeFileSync(join(project, 'App/public/build.json'), JSON.stringify({ flavor }))
  return spawnSync('sh', [join(ios, 'guard-release.sh')], {
    env: { PATH: process.env.PATH, CONFIGURATION: configuration, SRCROOT: project },
    encoding: 'utf8',
  })
}

test('a release build takes the live web files only', () => {
  assert.equal(build('Release', 'live').status, 0)
  for (const flavor of ['demo', null]) {
    const run = build('Release', flavor)
    assert.equal(run.status, 1)
    assert.match(run.stdout, /^error: .*sync:live/)
  }
})

test('a debug build may carry the preview data', () => {
  assert.equal(build('Debug', 'demo').status, 0)
})

test('the Xcode target runs the step', () => {
  const project = readFileSync(join(ios, 'App.xcodeproj/project.pbxproj'), 'utf8')
  const id = /(\w{24}) \/\* Guard release \*\/ = \{\s*isa = PBXShellScriptBuildPhase/.exec(project)
  assert.ok(id, 'no build phase')
  assert.match(project, new RegExp(`buildPhases = \\([^)]*${id[1]} /\\* Guard release \\*/`))
  assert.match(project, /shellScript = "sh \\"\$SRCROOT\/guard-release\.sh\\"\\n";/)
})
