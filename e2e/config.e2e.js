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

// Offline checks of commands that only read and write configuration:
// aio config, aio where / console where and aio auth ctx.

const fs = require('fs')
const path = require('path')
const { createSandbox, writeFiles } = require('./helpers')

jest.useRealTimers()
jest.setTimeout(120000)

let sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

const get = async (args, options) => (await sandbox.aio(['config', 'get', ...args], options)).stdout.trim()

describe('aio config', () => {
  test('local config overrides global config, and each can be read and cleared on its own', async () => {
    await sandbox.aio(['config', 'set', '--global', 'e2e.key', 'global'])
    expect(await get(['e2e.key'])).toBe('global')

    await sandbox.aio(['config', 'set', '--local', 'e2e.key', 'local'])
    expect(await get(['e2e.key'])).toBe('local')
    expect(await get(['--global', 'e2e.key'])).toBe('global')
    expect(await get(['--local', 'e2e.key'])).toBe('local')

    await sandbox.aio(['config', 'clear', '--local', '--force'])
    expect(await get(['e2e.key'])).toBe('global')

    await sandbox.aio(['config', 'clear', '--global', '--force'])
    expect(await get(['e2e.key'])).toBe('')
  })

  test('.env and environment variables override both config files', async () => {
    await sandbox.aio(['config', 'set', '--global', 'e2e.key', 'global'])
    await sandbox.aio(['config', 'set', '--local', 'e2e.key', 'local'])

    writeFiles(sandbox.project, { '.env': 'AIO_E2E_KEY=dotenv\n' })
    expect(await get(['e2e.key'])).toBe('dotenv')
    expect(await get(['--env', 'e2e.key'])).toBe('dotenv')

    const env = { AIO_E2E_KEY: 'env' }
    expect(await get(['e2e.key'], { env })).toBe('env')
    expect(await get(['--env', 'e2e.key'], { env })).toBe('env')
    expect(await get(['--local', 'e2e.key'], { env })).toBe('local')
    expect(await get(['--global', 'e2e.key'], { env })).toBe('global')
  })

  test('config list --json prints the merged config', async () => {
    await sandbox.aio(['config', 'set', '--global', 'e2e.global', 'g'])
    await sandbox.aio(['config', 'set', '--local', 'e2e.local', 'l'])
    writeFiles(sandbox.project, { '.env': 'AIO_E2E_DOTENV=d\n' })

    const config = JSON.parse((await sandbox.aio(['config', 'list', '--json'])).stdout)
    expect(config.e2e).toEqual({ global: 'g', local: 'l', dotenv: 'd' })
  })

  test('config set reads a value from a JSON file with --file --json', async () => {
    writeFiles(sandbox.project, { 'value.json': { nested: { list: [1, 2] } } })
    await sandbox.aio(['config', 'set', 'e2e.fromfile', 'value.json', '--file', '--json'])
    expect(JSON.parse(await get(['e2e.fromfile', '--json']))).toEqual({ nested: { list: [1, 2] } })
  })
})

describe('console context', () => {
  test('aio where and aio console where show the org, project and workspace from config', async () => {
    expect((await sandbox.aio(['where'])).stdout).toMatch([
      'You are currently in:',
      '1. Org: <no org selected>',
      '2. Project: <no project selected>',
      '3. Workspace: <no workspace selected>'
    ].join('\n'))

    await sandbox.aio(['config', 'set', 'console.org.name', 'E2E Org'])
    await sandbox.aio(['config', 'set', 'console.project.title', 'E2E Project'])
    await sandbox.aio(['config', 'set', 'console.workspace.name', 'Stage'])

    expect((await sandbox.aio(['where'])).stdout).toMatch([
      '1. Org: E2E Org',
      '2. Project: E2E Project',
      '3. Workspace: Stage'
    ].join('\n'))
    expect(JSON.parse((await sandbox.aio(['console', 'where', '--json'])).stdout))
      .toEqual({ org: 'E2E Org', project: 'E2E Project', workspace: 'Stage' })
  })
})

describe('aio auth ctx', () => {
  test('lists, sets and reads IMS contexts', async () => {
    await sandbox.aio(['config', 'set', 'ims.contexts.e2e.client_id', 'e2e-client'])
    await sandbox.aio(['config', 'set', 'ims.contexts.other.client_id', 'other-client'])

    expect(JSON.parse((await sandbox.aio(['auth', 'ctx', '--list', '--json'])).stdout)).toEqual(['e2e', 'other'])
    expect((await sandbox.aio(['auth', 'ctx'])).stdout.trim()).toBe('')

    expect((await sandbox.aio(['auth', 'ctx', '--set', 'e2e'])).stdout.trim()).toBe('e2e')
    expect((await sandbox.aio(['auth', 'ctx'])).stdout.trim()).toBe('e2e')
    // --set writes the current context to the local .aio, not the global config.
    expect(fs.readFileSync(path.join(sandbox.project, '.aio'), 'utf8')).toMatch(/current:\s*"e2e"/)

    expect(JSON.parse((await sandbox.aio(['auth', 'ctx', '--value', '--ctx', 'other', '--json'])).stdout))
      .toEqual({ name: 'other', data: { client_id: 'other-client' }, local: false })
  })
})
