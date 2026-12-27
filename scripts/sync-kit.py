"""Copy the shared files into every place that ships them, or check the copies.

    python scripts/sync-kit.py            copy
    python scripts/sync-kit.py --check    fail if a copy differs

`kit/` is the one source of the files that start with `vela-` in each starter.
The contract a generated repository carries is the one this repository was
checked against. Change a file there, then run this.
"""
import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NOTEBOOK = ('vela-app.css', 'vela-theme.js', 'vela-viewport.js')


def copies():
    kit = sorted(path.name for path in (ROOT / 'kit').iterdir() if path.is_file())
    # Not every app shows pictures or is edited on two devices at once. The kit
    # keeps these files for the ones that do.
    whole = [name for name in kit if name not in ('vela-media.js', 'vela-sync.js')]
    for starter, names in (('notebook', NOTEBOOK), ('local', whole), ('integration', whole)):
        for name in names:
            yield ROOT / 'kit' / name, ROOT / 'starters' / starter / name
    record = json.loads((ROOT / 'scripts/contract.json').read_text(encoding='utf-8'))
    for name in ('contract.json', *record['files']):
        yield ROOT / 'scripts' / name, ROOT / 'repository/common/scripts' / name


def text(path):
    return path.read_bytes().replace(b'\r\n', b'\n') if path.is_file() else None


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--check', action='store_true')
    options = parser.parse_args()
    different = [(source, target) for source, target in copies() if text(source) != text(target)]
    if options.check and different:
        raise SystemExit('Different from the shared file:\n' + '\n'.join(f'  {target.relative_to(ROOT).as_posix()}' for _, target in different)
                         + '\nChange the file in kit/ or scripts/, then run scripts/sync-kit.py.')
    for source, target in different:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(source.read_bytes())
    print(f'{len(different)} copied' if different else 'Every copy is the same')
