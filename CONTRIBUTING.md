# Contributing

Thanks for choosing to contribute!

The following are a set of guidelines to follow when contributing to this project.

## Code Of Conduct

This project adheres to the Adobe [code of conduct](CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code. Please report unacceptable behavior to [Grp-opensourceoffice@adobe.com](mailto:Grp-opensourceoffice@adobe.com).

## Contributor License Agreement

All third-party contributions to this project must be accompanied by a signed contributor license agreement. This gives Adobe permission to redistribute your contributions as part of the project. [Sign our CLA](http://opensource.adobe.com/cla.html). You only need to submit an Adobe CLA one time, so if you have submitted one previously, you are good to go!

## Code Reviews

All submissions should come in the form of pull requests and need to be reviewed by project committers. Read [GitHub's pull request documentation](https://help.github.com/articles/about-pull-requests/) for more information on sending pull requests.

Lastly, please follow the [pull request template](PULL_REQUEST_TEMPLATE.md) when submitting a pull request!

## End-to-end tests

The `E2E tests` GitHub Actions workflow runs on pull requests to `master`, after each
push to `master` (including merged pull requests), and manually using `workflow_dispatch`.
It runs on Ubuntu with Node.js 20.17.0 (the minimum in `engines`), 22 and 24, and installs
dependencies from the committed lockfile.

The suites in `e2e/` run the real `bin/run` and need no Adobe login. Tests in
`e2e/*.e2e.js` use a temporary home, config, data and cache directory, and ignore `AIO_*`
and `WSK_*` variables set in your shell, so they do not change your own aio setup.

- `e2e.js`: errors render through oclif; every bundled plugin is installed; every command
  module loads and renders help; `aio certificate` and `aio config`; `aio app init` with
  `npm install`
- `cli.e2e.js`: version, help and the `rt` alias, unknown commands, `aio info`, telemetry
  opt-in and opt-out, the update notice, and autocomplete
- `config.e2e.js`: global and local config, `.env` and environment variable overrides,
  `aio where`, `aio console where` and `aio auth ctx`
- `runtime.e2e.js`: `aio rt property` and the error when no credentials are set
- `plugins.e2e.js`: link, install, run, help, completion, rollback and uninstall of a
  fixture plugin
- `app.e2e.js`: `aio app init` with each linter, `app info`, `app add/delete ci`,
  `app delete action`, `app build`, `app pack` and `app dev` on a fixture app
- `network.e2e.js`: `aio discover` and `aio update --list` against the npm registry

Only `network.e2e.js` and the `cli init test` test in `e2e.js` (which runs `npm install`)
need network access. The other tests pass with outbound network blocked.

To run the same suite locally:

```sh
npm ci --legacy-peer-deps
npm run e2e -- --ci --runInBand
```
