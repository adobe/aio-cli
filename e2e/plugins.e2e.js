/*
Copyright 2026 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0
Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
*/

// Plugin lifecycle with a local fixture plugin, so no network is needed:
// link, install, run, autocomplete, and aio rollback (src/commands/rollback.js).

const fs = require('fs')
const path = require('path')
const { FIXTURE_PLUGIN_NAME, bashComplete, createSandbox, npmPack, writeFixturePlugin } = require('./helpers')

jest.useRealTimers()
jest.setTimeout(180000)

let sandbox
let pluginDir

beforeEach(() => {
  sandbox = createSandbox()
  pluginDir = writeFixturePlugin(path.join(sandbox.dir, 'fixture-plugin'))
})

afterEach(() => {
  sandbox.cleanup()
})

test('a linked plugin adds commands and help, and aio rollback leaves it alone', async () => {
  expect((await sandbox.aio(['plugins', 'link', pluginDir, '--no-install'])).stderr).toMatch('done')
  expect((await sandbox.aio(['plugins'])).stdout).toMatch(`${FIXTURE_PLUGIN_NAME} 1.0.0 (link) ${pluginDir}`)

  expect((await sandbox.aio(['e2e', 'hello', 'bob', '--loud'])).stdout.trim()).toBe('hello from fixture [bob,--loud]')
  expect((await sandbox.aio(['help', 'e2e'])).stdout).toMatch(/e2e hello\s+Fixture command for the aio-cli e2e tests/)

  // aio rollback only clears plugins installed from npm (type "user").
  expect((await sandbox.aio(['rollback', '--list'])).stdout.trim()).toBe('no installed plugins to clear')

  await sandbox.aio(['plugins', 'unlink', FIXTURE_PLUGIN_NAME])
  expect((await sandbox.aio(['e2e', 'hello'], { reject: false })).exitCode).toBe(127)
})

test('an installed plugin runs, updates autocomplete, and aio rollback uninstalls it', async () => {
  const tarball = await npmPack(pluginDir)
  await sandbox.aio(['autocomplete', 'bash'])
  expect(await bashComplete(sandbox, ['aio', 'e2e', ''])).toEqual([])

  // A bare path is treated as a GitHub shorthand, so install from a file: URL.
  expect((await sandbox.aio(['plugins', 'install', `file://${tarball}`])).stderr).toMatch('installed v1.0.0')
  expect((await sandbox.aio(['plugins'])).stdout).toMatch(new RegExp(`^${FIXTURE_PLUGIN_NAME} 1\\.0\\.0$`, 'm'))
  expect((await sandbox.aio(['e2e', 'hello', 'alice'])).stdout.trim()).toBe('hello from fixture [alice]')
  expect(await bashComplete(sandbox, ['aio', 'e2e', ''])).toEqual(['hello'])

  const list = await sandbox.aio(['rollback', '--list'])
  expect(list.stdout).toMatch(/plugin\s+version/)
  expect(list.stdout).toMatch(new RegExp(`${FIXTURE_PLUGIN_NAME}\\s+1\\.0\\.0`))

  const rollback = await sandbox.aio(['rollback', '--no-confirm'])
  expect(rollback.stderr).toMatch(`Uninstalling ${FIXTURE_PLUGIN_NAME}... done`)

  expect((await sandbox.aio(['plugins'])).stdout).toMatch('No plugins installed.')
  expect((await sandbox.aio(['e2e', 'hello'], { reject: false })).exitCode).toBe(127)
  expect(await bashComplete(sandbox, ['aio', 'e2e', ''])).toEqual([])
  const userPackage = JSON.parse(fs.readFileSync(path.join(sandbox.env.AIO_DATA_DIR, 'package.json'), 'utf8'))
  expect(userPackage.dependencies).toEqual({})
  expect((await sandbox.aio(['rollback', '--list'])).stdout.trim()).toBe('no installed plugins to clear')
})
