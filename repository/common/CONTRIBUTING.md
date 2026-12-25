# Contributing to __NAME__

Start a branch from `dev` and open your pull request into `dev`. Say what was
wrong, what happens now and what you tried. Add a test when behavior changes and
a line in `CHANGELOG.md` under Unreleased. Keep keys, personal data and build
output out of commits.

You need Python 3.12 and Node.js 22.

```text
python -m pip install -r scripts/requirements-check.txt
python -m unittest discover -s tests
node --test tests/*.test.mjs
python scripts/automation.py build
python scripts/verify.py
```

The browser test installs the built ZIP in a disposable Vela server. It needs a
checkout of [Vela](https://github.com/jhd3197/vela) with its dashboard built and
Playwright installed:

```text
VELA_ROOT=../vela node tests/browser/app.e2e.mjs
```

The files that start with `vela-` are the same in every Vela app. Change them in
[vela-templates](https://github.com/jhd3197/vela-templates) and copy them here.

Pushing `main` builds, tests and publishes a release: the next patch version, or
the one in `__ID__/app.json` when it is higher. Published files never change.

Report a security problem privately, as described in [SECURITY.md](SECURITY.md).
Contributions are under the [MIT license](LICENSE).
