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

// Shared helpers for the *.e2e.js suites. Every CLI run gets its own HOME,
// global config, oclif data and cache directories, so tests never read or
// change the developer's real aio setup.

const execa = require('execa')
const fs = require('fs')
const https = require('https')
const net = require('net')
const os = require('os')
const path = require('path')
const zlib = require('zlib')

const ROOT = path.resolve(__dirname, '..')
const BIN_RUN = path.join(ROOT, 'bin', 'run')

/**
 * Creates an isolated directory tree for running the CLI.
 *
 * @returns {object} the sandbox: its directories, env, an aio() runner and cleanup()
 */
const createSandbox = () => {
  // realpath: on macOS os.tmpdir() is a symlink, and the CLI prints resolved paths.
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'aio-e2e-'))
  const home = path.join(dir, 'home')
  const project = path.join(dir, 'project')
  fs.mkdirSync(home)
  fs.mkdirSync(project)

  // Drop aio and OpenWhisk settings inherited from the developer's shell, e.g.
  // WSK_CONFIG_FILE, which would point the runtime plugin at their real .wskprops.
  const inheritedEnv = Object.fromEntries(Object.entries(process.env)
    .filter(([name]) => !/^(AIO_|WSK_|WHISK_|__OW_)/i.test(name)))
  const env = {
    ...inheritedEnv,
    HOME: home,
    USERPROFILE: home,
    AIO_CONFIG_FILE: path.join(home, 'aio-config'),
    AIO_CONFIG_DIR: path.join(dir, 'oclif-config'),
    AIO_DATA_DIR: path.join(dir, 'oclif-data'),
    AIO_CACHE_DIR: path.join(dir, 'oclif-cache'),
    WSK_CONFIG_FILE: path.join(home, '.wskprops'),
    AIO_TELEMETRY_DISABLED: 'true',
    // Otherwise every run starts a detached process that fetches the latest version from npm.
    AIO_SKIP_NEW_VERSION_CHECK: 'true',
    // Plain output, so assertions do not depend on how CI reports color support.
    FORCE_COLOR: '0'
  }

  return {
    dir,
    home,
    project,
    env,
    /**
     * Runs bin/run with the sandbox env, in the sandbox project directory by default.
     *
     * @param {Array<string>} args the CLI arguments
     * @param {object} [options] execa options; options.env is merged into the sandbox env
     * @returns {Promise<object>} the execa result
     */
    aio: (args, options = {}) => execa(process.execPath, [BIN_RUN, ...args], {
      cwd: project,
      stdin: 'ignore',
      timeout: 5 * 60 * 1000,
      ...options,
      env: { ...env, ...options.env },
      extendEnv: false
    }),
    /**
     * Spawns bin/run without waiting for it to exit.
     *
     * @param {Array<string>} args the CLI arguments
     * @param {object} [options] execa options; options.env is merged into the sandbox env
     * @returns {object} the execa child process, with stdout and stderr interleaved in child.all
     */
    spawnAio: (args, options = {}) => execa(process.execPath, [BIN_RUN, ...args], {
      cwd: project,
      stdin: 'ignore',
      all: true,
      reject: false,
      ...options,
      env: { ...env, ...options.env },
      extendEnv: false
    }),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Writes files relative to a directory, creating parent directories.
 *
 * @param {string} dir the base directory
 * @param {object} files a map of relative path to content; objects are written as JSON
 */
const writeFiles = (dir, files) => {
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(dir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
  }
}

const FIXTURE_PLUGIN_NAME = 'aio-e2e-fixture-plugin'

/**
 * Writes a minimal oclif plugin with one command, `aio e2e hello [NAME]`.
 * It has no dependencies, so linking or installing it needs no network.
 *
 * @param {string} dir the directory to create the plugin in
 * @returns {string} the plugin directory
 */
const writeFixturePlugin = (dir) => {
  writeFiles(dir, {
    'package.json': {
      name: FIXTURE_PLUGIN_NAME,
      version: '1.0.0',
      files: ['src'],
      oclif: { commands: './src/commands' }
    },
    'src/commands/e2e/hello.js': [
      'class Hello {',
      '  static async run (argv) {',
      // eslint-disable-next-line no-template-curly-in-string -- source code of the fixture command
      '    process.stdout.write(`hello from fixture [${argv.join(\',\')}]\\n`)',
      '  }',
      '}',
      'Hello.description = \'Fixture command for the aio-cli e2e tests\'',
      'Hello.strict = false',
      'module.exports = Hello',
      ''
    ].join('\n')
  })
  return dir
}

/**
 * Runs `npm pack` on a directory.
 *
 * @param {string} dir the package directory
 * @returns {Promise<string>} the absolute path of the tarball
 */
const npmPack = async (dir) => {
  const { stdout } = await execa('npm', ['pack', '--silent'], { cwd: dir })
  return path.join(dir, stdout.trim().split('\n').pop())
}

const FIXTURE_APP_PACKAGE = 'e2e-app'

/**
 * Writes a dependency-free App Builder app with one web action, `echo`,
 * which returns `hello <name>` using a local module so the build has to bundle it.
 *
 * @param {string} dir the app directory
 * @returns {string} the app directory
 */
const writeFixtureApp = (dir) => {
  writeFiles(dir, {
    'package.json': { name: FIXTURE_APP_PACKAGE, version: '0.0.1', private: true },
    '.env': '',
    'app.config.yaml': [
      'application:',
      '  actions: actions',
      '  runtimeManifest:',
      '    packages:',
      `      ${FIXTURE_APP_PACKAGE}:`,
      '        license: Apache-2.0',
      '        actions:',
      '          echo:',
      '            function: actions/echo/index.js',
      '            web: \'yes\'',
      '            runtime: nodejs:22',
      ''
    ].join('\n'),
    'actions/echo/greeting.js': 'module.exports = name => \'hello \' + name\n',
    'actions/echo/index.js': [
      'const greeting = require(\'./greeting\')',
      'exports.main = params => ({ statusCode: 200, body: { message: greeting(params.name || \'world\') } })',
      ''
    ].join('\n')
  })
  return dir
}

/**
 * Writes a local .aio with a selected org, project and workspace, as written by
 * `aio app use`. Commands such as `aio app pack` need a project to be selected.
 *
 * @param {string} dir the app directory
 */
const writeProjectConfig = (dir) => {
  writeFiles(dir, {
    '.aio': {
      project: {
        id: '1',
        name: 'e2e-project',
        title: 'E2E Project',
        org: { id: '2', name: 'E2E Org', ims_org_id: 'E2E@AdobeOrg' },
        workspace: {
          id: '3',
          name: 'Stage',
          details: { credentials: [], services: [], runtime: { namespaces: [] } }
        }
      }
    }
  })
}

/**
 * Lists the files in a zip archive, with their uncompressed content.
 *
 * @param {string} file the zip file
 * @returns {object} a map of entry name to Buffer
 */
const readZip = (file) => {
  const zip = fs.readFileSync(file)
  // The end of central directory record is the last 22 bytes when there is no archive comment.
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (eocd < 0) {
    throw new Error(`${file} is not a zip file`)
  }
  const count = zip.readUInt16LE(eocd + 10)
  let offset = zip.readUInt32LE(eocd + 16)
  const entries = {}
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(offset + 10)
    const compressedSize = zip.readUInt32LE(offset + 20)
    const nameLength = zip.readUInt16LE(offset + 28)
    const extraLength = zip.readUInt16LE(offset + 30)
    const commentLength = zip.readUInt16LE(offset + 32)
    const localHeader = zip.readUInt32LE(offset + 42)
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength)
    const dataStart = localHeader + 30 + zip.readUInt16LE(localHeader + 26) + zip.readUInt16LE(localHeader + 28)
    const data = zip.subarray(dataStart, dataStart + compressedSize)
    if (!name.endsWith('/')) {
      entries[name] = method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data)
    }
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/**
 * Finds a free TCP port on localhost.
 *
 * @returns {Promise<number>} the port
 */
const getFreePort = () => new Promise((resolve, reject) => {
  const server = net.createServer()
  server.on('error', reject)
  server.listen(0, () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

/**
 * Sends a GET request over https, trusting only the given certificate.
 *
 * @param {string} url the url
 * @param {Buffer|string} ca the only certificate to trust, e.g. a self-signed server certificate
 * @returns {Promise<object>} the status code and the body as a string
 */
const httpsGet = (url, ca) => new Promise((resolve, reject) => {
  https.get(url, { ca }, res => {
    let body = ''
    res.setEncoding('utf8')
    res.on('data', chunk => { body += chunk })
    res.on('end', () => resolve({ statusCode: res.statusCode, body }))
  }).on('error', reject)
})

/**
 * Polls until a function returns a truthy value.
 *
 * @param {Function} fn a sync or async function
 * @param {string} description what is awaited, used in the timeout error
 * @param {number} [timeoutMs] how long to wait
 * @returns {Promise<any>} the truthy value
 */
const waitFor = async (fn, description, timeoutMs = 60000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await fn()
    if (value) {
      return value
    }
    await new Promise(resolve => setTimeout(resolve, 200))
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for ${description}`)
}

/**
 * Runs the bash completion function that `aio autocomplete` generated, the way
 * bash does when the user presses tab.
 *
 * @param {object} sandbox the sandbox whose autocomplete cache to use
 * @param {Array<string>} words the command line, e.g. ['aio', 'config', 'g']
 * @returns {Promise<Array<string>>} the sorted, unique completions
 */
const bashComplete = async (sandbox, words) => {
  const completionScript = path.join(sandbox.env.AIO_CACHE_DIR, 'autocomplete', 'functions', 'bash', 'aio.bash')
  /* eslint-disable no-template-curly-in-string -- bash, not JavaScript */
  const script = [
    'source "$1"',
    'shift',
    'COMP_WORDS=("$@")',
    'COMP_CWORD=$(( ${#COMP_WORDS[@]} - 1 ))',
    'COMP_LINE="${COMP_WORDS[*]}"',
    'COMP_POINT=${#COMP_LINE}',
    '_aio_autocomplete',
    'printf \'%s\\n\' "${COMPREPLY[@]}"'
  ].join('\n')
  /* eslint-enable no-template-curly-in-string */
  const { stdout } = await execa('bash', ['-c', script, 'complete', completionScript, ...words], { env: sandbox.env, extendEnv: false })
  return [...new Set(stdout.split('\n').filter(Boolean))].sort()
}

module.exports = {
  ROOT,
  BIN_RUN,
  FIXTURE_APP_PACKAGE,
  FIXTURE_PLUGIN_NAME,
  bashComplete,
  createSandbox,
  getFreePort,
  httpsGet,
  npmPack,
  readZip,
  waitFor,
  writeFiles,
  writeFixtureApp,
  writeFixturePlugin,
  writeProjectConfig
}
