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

// Offline checks of the CLI shell: version, help, unknown commands, `aio info`,
// telemetry settings, the update notice and shell autocomplete.

const fs = require('fs')
const path = require('path')
const { stripVTControlCharacters } = require('util')
const { ROOT, bashComplete, createSandbox, writeFiles } = require('./helpers')
const pkg = require('../package.json')

jest.useRealTimers()
jest.setTimeout(120000)

const escapeRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const installedVersion = name => JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version

let sandbox

beforeEach(() => {
  sandbox = createSandbox()
})

afterEach(() => {
  sandbox.cleanup()
})

describe('version and help', () => {
  test.each(['--version', '-v'])('%s prints the CLI and Node versions without a Node support warning', async (flag) => {
    const { stdout } = await sandbox.aio([flag])
    // The CI matrix runs every supported Node line, so a warning here means engines and CI disagree.
    expect(stdout).not.toMatch('is not supported')
    expect(stdout).toMatch(new RegExp(`^${escapeRegExp(pkg.name)}/${escapeRegExp(pkg.version)} \\S+ node-${escapeRegExp(process.version)}$`))
  })

  test('help lists the bundled topics and the root commands', async () => {
    const { stdout } = await sandbox.aio(['help'])
    const topics = stdout.split(/^TOPICS$/m)[1].split(/^COMMANDS$/m)[0]
    const commands = stdout.split(/^COMMANDS$/m)[1]
    for (const topic of ['app', 'auth', 'certificate', 'config', 'console', 'event', 'plugins', 'runtime', 'templates']) {
      expect(topics).toMatch(new RegExp(`^ {2}${topic} `, 'm'))
    }
    // discover, rollback and update are this repo's own commands; the others come from bundled plugins.
    for (const command of ['autocomplete', 'discover', 'info', 'login', 'rollback', 'rt', 'telemetry', 'update']) {
      expect(commands).toMatch(new RegExp(`^ {2}${command} `, 'm'))
    }
  })

  test.each([
    [['rt', '--help'], ['runtime', '--help']],
    [['rt', 'action', '--help'], ['runtime', 'action', '--help']],
    [['help', 'rt'], ['help', 'runtime']]
  ])('aio %j shows the same help as aio %j', async (aliasArgs, canonicalArgs) => {
    const alias = await sandbox.aio(aliasArgs)
    const canonical = await sandbox.aio(canonicalArgs)
    expect(canonical.stdout).toMatch(/^ {2}runtime action/m)
    expect(alias.stdout).toBe(canonical.stdout)
  })

  test('an unknown command exits with 127 and suggests aio help', async () => {
    const result = await sandbox.aio(['no-such-command'], { reject: false })
    expect(result.exitCode).toBe(127)
    expect(result.stderr).toMatch('no-such-command is not a aio command')
    expect(result.stderr).toMatch('Run aio help for a list of available commands.')
  })
})

describe('aio info', () => {
  test('lists every bundled plugin with its installed version', async () => {
    const { stdout } = await sandbox.aio(['info'])
    const corePlugins = [pkg.name, ...pkg.oclif.plugins]
    for (const name of corePlugins) {
      const version = name === pkg.name ? pkg.version : installedVersion(name)
      expect(stdout).toMatch(new RegExp(`^\\s+${escapeRegExp(name)} ${escapeRegExp(version)}$`, 'm'))
    }

    const json = JSON.parse((await sandbox.aio(['info', '--json'])).stdout)
    expect(Object.keys(json)).toEqual(expect.arrayContaining(['System', 'Binaries', 'npmGlobalPackages', 'CLI Plugins']))
    expect(json['CLI Plugins'].core.map(({ name }) => name).sort()).toEqual(corePlugins.sort())
    expect(json['CLI Plugins'].user).toEqual([])
  })
})

describe('telemetry', () => {
  test('aio telemetry off and on store the opt-out in the global config', async () => {
    const optOut = async () => JSON.parse((await sandbox.aio(['config', 'get', '--global', 'aio-cli-telemetry', '--json'])).stdout).optOut

    expect((await sandbox.aio(['telemetry', 'off'])).stdout).toMatch('Telemetry is off.')
    expect(await optOut()).toBe(true)

    expect((await sandbox.aio(['telemetry', 'on'])).stdout).toMatch('Telemetry is on!')
    expect(await optOut()).toBe(false)

    // AIO_TELEMETRY_DISABLED, which every e2e run sets, wins over the stored setting.
    expect((await sandbox.aio(['telemetry'])).stdout).toMatch('Telemetry is off.')
  })
})

describe('update notice', () => {
  // The notice comes from @oclif/plugin-warn-if-update-available, configured in
  // package.json. It compares the CLI version with the latest version cached in
  // <cache dir>/version; a fresh cache file means no network request is made.
  const run = async (latest) => {
    writeFiles(sandbox.env.AIO_CACHE_DIR, { version: { latest } })
    const { stderr } = await sandbox.aio(['config', 'get', 'e2e.none'], { env: { AIO_SKIP_NEW_VERSION_CHECK: '' } })
    return stripVTControlCharacters(stderr)
  }

  test('no notice when the CLI is up to date', async () => {
    expect(await run(pkg.version)).not.toMatch('update available')
  })

  test('the notice uses the message from package.json when a newer version exists', async () => {
    const stderr = await run('999.0.0')
    expect(stderr).toMatch(`${pkg.name} update available from ${pkg.version} to 999.0.0.`)
    expect(stderr).toMatch(`Run npm install -g ${pkg.name} to update.`)
  })
})

describe('autocomplete', () => {
  test('aio autocomplete builds bash and zsh completion that completes commands and flags', async () => {
    const { stdout } = await sandbox.aio(['autocomplete', 'bash'])
    expect(stdout).toMatch('aio autocomplete')

    const functions = path.join(sandbox.env.AIO_CACHE_DIR, 'autocomplete', 'functions')
    expect(fs.existsSync(path.join(functions, 'bash', 'aio.bash'))).toBe(true)
    expect(fs.existsSync(path.join(functions, 'zsh', '_aio'))).toBe(true)

    expect(await bashComplete(sandbox, ['aio', 'conf'])).toEqual(['config'])
    expect(await bashComplete(sandbox, ['aio', 'config', ''])).toEqual(expect.arrayContaining(['get', 'set', 'delete', 'list', 'clear']))
    expect(await bashComplete(sandbox, ['aio', 'config', 'g'])).toEqual(['get'])
    expect(await bashComplete(sandbox, ['aio', 'roll'])).toEqual(['rollback'])
    expect(await bashComplete(sandbox, ['aio', 'certificate', 'generate', '--ke'])).toEqual(['--keyout'])
  })
})
