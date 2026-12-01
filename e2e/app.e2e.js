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

// Offline App Builder flows: app init (without npm install), the app add/delete
// subcommands, app info, app build, app pack and the local app dev server.

const execa = require('execa')
const fs = require('fs')
const path = require('path')
const {
  FIXTURE_APP_PACKAGE, createSandbox, getFreePort, httpsGet, readZip, waitFor,
  writeFiles, writeFixtureApp, writeProjectConfig
} = require('./helpers')

jest.useRealTimers()
jest.setTimeout(180000)

let sandbox
let appDir

beforeEach(() => {
  sandbox = createSandbox()
  // The app package name comes from the directory name.
  appDir = path.join(sandbox.dir, FIXTURE_APP_PACKAGE)
  fs.mkdirSync(appDir)
})

afterEach(() => {
  sandbox.cleanup()
})

const readJson = file => JSON.parse(fs.readFileSync(path.join(appDir, file), 'utf8'))
const exists = file => fs.existsSync(path.join(appDir, file))

/**
 * Runs `aio app init` without logging in or installing dependencies.
 *
 * @param {string} linter the --linter value
 * @returns {Promise<object>} the execa result
 */
const appInit = linter => sandbox.aio(['app', 'init', '-y', '--no-login', '--standalone-app', '--no-install', '--linter', linter], { cwd: appDir })

describe('aio app init', () => {
  const templateFiles = [
    'actions/generic/index.js',
    'actions/publish-events/index.js',
    'actions/utils.js',
    'test/generic.test.js',
    'test/publish-events.test.js',
    'test/utils.test.js',
    'e2e/generic.e2e.test.js',
    'web-src/index.html',
    'web-src/src/index.js',
    '.github/workflows/deploy_prod.yml',
    '.github/workflows/deploy_stage.yml',
    '.github/workflows/pr_test.yml',
    'app.config.yaml',
    'package.json',
    '.env',
    'README.md'
  ]

  test.each([
    ['none', []],
    ['basic', ['eslint', 'eslint-plugin-jest']],
    ['adobe-recommended', ['@adobe/eslint-config-aio-lib-config', 'eslint-plugin-jest']]
  ])('--linter %s creates the app with the matching lint setup', async (linter, eslintDependencies) => {
    await appInit(linter)

    expect(templateFiles.filter(file => !exists(file))).toEqual([])
    expect(exists('node_modules')).toBe(false)

    const pkg = readJson('package.json')
    expect(pkg.name).toBe(FIXTURE_APP_PACKAGE)
    expect(Object.keys(pkg.devDependencies)).toEqual(expect.arrayContaining(eslintDependencies))
    expect(Object.keys(pkg.devDependencies).some(name => name.includes('eslint'))).toBe(linter !== 'none')
    expect(pkg.scripts.lint === undefined).toBe(linter === 'none')
    expect(exists('.eslintrc.json')).toBe(linter !== 'none')
  })
})

describe('commands on a generated app', () => {
  beforeEach(async () => {
    await appInit('none')
  })

  test('app info lists the actions from app.config.yaml', async () => {
    const info = JSON.parse((await sandbox.aio(['app', 'info', '--json'], { cwd: appDir })).stdout)
    const manifestPackage = info.all.application.manifest.full.packages[FIXTURE_APP_PACKAGE]
    expect(Object.keys(manifestPackage.actions).sort()).toEqual(['generic', 'publish-events'])
  })

  test('templates info and app list extension-points work without a login', async () => {
    expect((await sandbox.aio(['templates', 'info'], { cwd: appDir })).stdout).toMatch('no app templates are installed')
    expect((await sandbox.aio(['app', 'list', 'extension-points'], { cwd: appDir })).stdout).toMatch('Extensions Points')
  })

  test('app delete ci and app add ci remove and restore the GitHub workflows', async () => {
    const workflows = path.join(appDir, '.github', 'workflows')
    await sandbox.aio(['app', 'delete', 'ci', '--yes'], { cwd: appDir })
    expect(fs.readdirSync(workflows)).toEqual([])

    await sandbox.aio(['app', 'add', 'ci'], { cwd: appDir })
    expect(fs.readdirSync(workflows).sort()).toEqual(['deploy_prod.yml', 'deploy_stage.yml', 'pr_test.yml'])
  })

  test('app delete action removes the action code, tests and config entry', async () => {
    await sandbox.aio(['app', 'delete', 'action', `${FIXTURE_APP_PACKAGE}/generic`, '--yes'], { cwd: appDir })

    expect(exists('actions/generic')).toBe(false)
    expect(exists('test/generic.test.js')).toBe(false)
    expect(exists('e2e/generic.e2e.test.js')).toBe(false)
    expect(exists('actions/publish-events/index.js')).toBe(true)
    const config = fs.readFileSync(path.join(appDir, 'app.config.yaml'), 'utf8')
    expect(config).not.toMatch(/^\s+generic:/m)
    expect(config).toMatch(/^\s+publish-events:/m)
  })
})

describe('fixture app', () => {
  beforeEach(() => {
    writeFixtureApp(appDir)
  })

  test('app build bundles each action into a zip that runs on its own', async () => {
    const { stdout, stderr } = await sandbox.aio(['app', 'build'], { cwd: appDir })
    expect(`${stdout}${stderr}`).toMatch('Built 1 action(s) for \'application\'')
    expect(exists('dist/last-built-actions.json')).toBe(true)

    const zip = readZip(path.join(appDir, 'dist', 'application', 'actions', FIXTURE_APP_PACKAGE, 'echo.zip'))
    expect(Object.keys(zip).sort()).toEqual(['index.js', 'package.json'])

    // Run the bundle alone: it only works if ./greeting was bundled into index.js.
    const runDir = path.join(sandbox.dir, 'built-action')
    writeFiles(runDir, { 'index.js': zip['index.js'].toString() })
    const { stdout: result } = await execa(process.execPath, ['-e',
      'const action = require(process.argv[1]); console.log(JSON.stringify(action.main({ name: "e2e" })))',
      path.join(runDir, 'index.js')])
    expect(JSON.parse(result)).toEqual({ statusCode: 200, body: { message: 'hello e2e' } })
  })

  test('app pack zips the app sources and deployment manifest, but not .aio or .env', async () => {
    writeProjectConfig(appDir)
    writeFiles(appDir, { '.env': 'AIO_RUNTIME_AUTH=secret\n' })

    const { stdout, stderr } = await sandbox.aio(['app', 'pack', '--no-lock-file'], { cwd: appDir })
    expect(`${stdout}${stderr}`).toMatch('Packaging done.')

    const zip = readZip(path.join(appDir, 'dist', 'app.zip'))
    expect(Object.keys(zip).sort()).toEqual([
      'actions/echo/greeting.js',
      'actions/echo/index.js',
      'app.config.yaml',
      'deploy.yaml',
      'package.json'
    ])
    expect(zip['deploy.yaml'].toString()).toMatch(new RegExp(`application:\\s+id: ${FIXTURE_APP_PACKAGE}\\s+version: 0\\.0\\.1`))
  })

  test('app dev serves web actions locally and reloads them when the code changes', async () => {
    // With a certificate in place, app dev does not open a browser to trust a new one.
    // Issued to localhost so the requests below can verify it instead of skipping TLS checks.
    fs.mkdirSync(path.join(appDir, 'dist', 'dev-keys'), { recursive: true })
    await sandbox.aio(['certificate', 'generate', '-n', 'localhost',
      '--keyout', 'dist/dev-keys/private.key', '--out', 'dist/dev-keys/cert-pub.crt', '--days', '2'], { cwd: appDir })
    const ca = fs.readFileSync(path.join(appDir, 'dist', 'dev-keys', 'cert-pub.crt'))

    const port = await getFreePort()
    const dev = sandbox.spawnAio(['app', 'dev'], { cwd: appDir, env: { PORT: `${port}` } })
    let output = ''
    dev.all.on('data', chunk => { output += chunk })

    try {
      // 'press CTRL+C' is logged before the server is listening; this line is logged after.
      await waitFor(() => output.includes(`server running on port : ${port}`), 'app dev to start')
        .catch(error => { throw new Error(`${error.message}, output:\n${output}`) })
      const url = `https://localhost:${port}/api/v1/web/${FIXTURE_APP_PACKAGE}`

      const response = await httpsGet(`${url}/echo?name=e2e`, ca)
      expect(response.statusCode).toBe(200)
      expect(JSON.parse(response.body)).toEqual({ message: 'hello e2e' })

      const missing = await httpsGet(`${url}/no-such-action`, ca)
      expect(missing.statusCode).toBe(404)

      writeFiles(appDir, {
        'actions/echo/index.js': 'exports.main = () => ({ statusCode: 200, body: { message: \'reloaded\' } })\n'
      })
      const reloaded = await waitFor(async () => {
        const { body } = await httpsGet(`${url}/echo`, ca)
        return body.includes('reloaded') && JSON.parse(body)
      }, 'app dev to serve the changed action')
      expect(reloaded).toEqual({ message: 'reloaded' })
    } finally {
      dev.kill('SIGINT')
    }
    const { exitCode } = await dev
    expect(exitCode).toBe(0)
  })
})
