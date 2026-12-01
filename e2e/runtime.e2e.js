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

// Offline checks of the bundled runtime plugin (aio runtime / aio rt).

const fs = require('fs')
const path = require('path')
const { createSandbox } = require('./helpers')

jest.useRealTimers()
jest.setTimeout(120000)

let sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

const namespace = async (options) => {
  const { stdout } = await sandbox.aio(['rt', 'property', 'get', '--namespace'], options)
  return stdout.match(/whisk namespace\s+(\S+)/)[1]
}

test('rt property set, get and unset the namespace in ~/.wskprops', async () => {
  const wskprops = path.join(sandbox.home, '.wskprops')
  // aio-cli-plugin-runtime 8.5.0 cannot create ~/.wskprops: `rt property set` fails with
  // "properties.set is not a function" when the file does not exist.
  fs.writeFileSync(wskprops, '')

  expect(await namespace()).toBe('_')
  expect((await sandbox.aio(['rt', 'property', 'get', '--apihost'])).stdout).toMatch(/whisk API host\s+https:\/\/adobeioruntime\.net/)

  await sandbox.aio(['rt', 'property', 'set', '--namespace', 'e2e-ns'])
  expect(fs.readFileSync(wskprops, 'utf8')).toMatch(/^NAMESPACE=e2e-ns$/m)
  expect(await namespace()).toBe('e2e-ns')

  // AIO_RUNTIME_NAMESPACE overrides .wskprops.
  expect(await namespace({ env: { AIO_RUNTIME_NAMESPACE: 'env-ns' } })).toBe('env-ns')

  await sandbox.aio(['rt', 'property', 'unset', '--namespace'])
  expect(fs.readFileSync(wskprops, 'utf8')).not.toMatch('NAMESPACE')
  expect(await namespace()).toBe('_')
})

test('runtime commands fail fast with a clear error when no credentials are configured', async () => {
  const result = await sandbox.aio(['rt', 'action', 'list'], { reject: false })
  expect(result.exitCode).not.toBe(0)
  expect(result.stderr).toMatch('failed to list the actions')
  expect(result.stderr).toMatch('An AUTH key must be specified')
})
