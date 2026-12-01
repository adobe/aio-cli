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

// Commands that call the public npm registry. They need network access but no
// Adobe login. The registry contents change over time, so these tests check
// the output format and ordering, not specific plugins or versions.

const { createSandbox } = require('./helpers')

jest.useRealTimers()
jest.setTimeout(120000)
jest.retryTimes(2)

let sandbox

beforeAll(() => {
  sandbox = createSandbox()
})

afterAll(() => {
  sandbox.cleanup()
})

/**
 * Runs aio discover and parses the plugin list.
 *
 * @param {Array<string>} flags the discover flags
 * @returns {Promise<object>} the count from the header and the listed plugins
 */
const discover = async (flags = []) => {
  const { stdout } = await sandbox.aio(['discover', ...flags])
  const count = Number(stdout.match(/^Discover plugins \((\d+)\)$/m)[1])
  const plugins = [...stdout.matchAll(/^ {2}● (\S+) · (\S+) · (.+)$/gm)]
    .map(([, name, version, date]) => ({ name, version, date: Date.parse(date) }))
  return { count, plugins }
}

test('discover lists only @adobe/aio-cli-plugin-* packages, newest first', async () => {
  const { count, plugins } = await discover()
  expect(count).toBeGreaterThan(0)
  expect(plugins).toHaveLength(count)
  for (const plugin of plugins) {
    expect(plugin.name).toMatch(/^@adobe\/aio-cli-plugin/)
    expect(plugin.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(plugin.date).not.toBeNaN()
  }
  const dates = plugins.map(plugin => plugin.date)
  expect(dates).toEqual([...dates].sort((a, b) => b - a))
})

test('discover --sort-field name --sort-order asc sorts by name', async () => {
  const { plugins } = await discover(['--sort-field', 'name', '--sort-order', 'asc'])
  const names = plugins.map(plugin => plugin.name)
  expect(names.length).toBeGreaterThan(0)
  expect(names).toEqual([...names].sort())
})

test('update --list reports core plugin updates and no user plugin updates', async () => {
  const { stdout } = await sandbox.aio(['update', '--list'])
  expect(stdout).toMatch(/^There are \d+ core plugin update\(s\), and 0 user plugin update\(s\) available\.$/m)
})
