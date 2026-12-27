"""Copy the reviewed app contract into this repository, or check the copy.

    python scripts/sync-contract.py            copy from ../vela-contracts
    python scripts/sync-contract.py --check    fail if a copied file was changed

The copy is taken from what is committed there, never from its working files,
and `contract.json` records the version, commit and digest of each file. The
check needs neither the other repository nor a network, so it runs in CI.
Change a shared file in vela-contracts, not here.
"""
import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
FILES = {
    'manifest-v2.schema.json': 'manifest-v2.schema.json',
    'app-check/check.mjs': 'app-check/check.mjs',
    'app-check/schema.mjs': 'app-check/schema.mjs',
    'app-check/zip.mjs': 'app-check/zip.mjs',
    'sync-contract.py': 'scripts/sync-contract.py',
}


def digest(data):
    # Line endings are a property of the checkout, not of the contract.
    return hashlib.sha256(data.replace(b'\r\n', b'\n')).hexdigest()


def git(source, *args):
    return subprocess.run(['git', '-C', str(source), *args], check=True, capture_output=True).stdout


def check(folder=HERE):
    record = json.loads((folder / 'contract.json').read_text(encoding='utf-8'))
    changed = [name for name, expected in record['files'].items()
               if not (folder / name).is_file() or digest((folder / name).read_bytes()) != expected]
    if set(record['files']) != set(FILES):
        changed.append('contract.json')
    if changed:
        raise SystemExit('Changed since the contract was copied: ' + ', '.join(sorted(changed))
                         + '\nChange it in vela-contracts, then run scripts/sync-contract.py.')
    print(f"Contract {record['version']} ({record['commit'][:12]}) is unchanged")


def sync(source, folder=HERE):
    commit = git(source, 'rev-parse', 'HEAD').decode().strip()
    version = json.loads(git(source, 'show', 'HEAD:package.json'))['version']
    contents = {name: git(source, 'show', 'HEAD:' + path) for name, path in FILES.items()}
    for name, data in contents.items():
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).write_bytes(data)
    record = {'source': 'vela-contracts', 'version': version, 'commit': commit,
              'files': {name: digest(data) for name, data in contents.items()}}
    (folder / 'contract.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(f'Copied contract {version} ({commit[:12]}). Review the diff and run the tests.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--from', dest='source', type=Path, default=HERE.parent.parent / 'vela-contracts')
    options = parser.parse_args()
    sys.exit(check() if options.check else sync(options.source))
