#!/usr/bin/env python3
"""Collect MinGW DLL dependencies and their MSYS2 redistribution licenses."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess


def output(*args):
    return subprocess.check_output(args, text=True, encoding='utf-8').strip()


def dependencies(path):
    return re.findall(r'DLL Name:\s*(\S+)', output('objdump', '-p', str(path)))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    root = args.directory.resolve()
    prefix = Path(output('cygpath', '-w', output('sh', '-c', 'printf "%s" "$MINGW_PREFIX"')))
    msys = Path(output('cygpath', '-w', '/'))
    system = Path(os.environ['SystemRoot']) / 'System32'
    search = {path.name.lower(): path for path in (prefix / 'bin').glob('*.dll')}
    system_names = {path.name.lower() for path in system.glob('*.dll')}
    notices = root / 'LICENSES/windows-libraries'
    copied = {}
    packages = set()
    pending = [root / 'lilka-emulator.exe', root / 'lilka_qemu_board_bridge.dll']
    while pending:
        binary = pending.pop()
        for name in dependencies(binary):
            key = name.lower()
            if key in copied or key == 'lilka_qemu_board_bridge.dll':
                continue
            if key.startswith(('api-ms-', 'ext-ms-')):
                continue
            source = search.get(key)
            if source is None:
                if key in system_names:
                    continue
                raise RuntimeError(f'Missing DLL required by {binary.name}: {name}')
            if key.startswith('msys-'):
                raise RuntimeError('The package must not depend on the MSYS runtime')
            target = root / source.name
            shutil.copy2(source, target)
            copied[key] = hashlib.sha256(target.read_bytes()).hexdigest()
            pending.append(target)
            unix_path = output('cygpath', '-u', str(source))
            package = output('pacman', '-Qoq', unix_path)
            if package in packages:
                continue
            found = False
            for entry in output('pacman', '-Qlq', package).splitlines():
                if '/share/licenses/' not in entry or entry.endswith('/'):
                    continue
                license_path = msys / entry.lstrip('/')
                if not license_path.is_file():
                    continue
                relative = entry.split('/share/licenses/', 1)[1]
                destination = notices / package / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(license_path, destination)
                found = True
            if not found:
                raise RuntimeError('Missing redistribution license for ' + package)
            packages.add(package)
    manifest = {'target': 'windows-x86_64', 'libraries': dict(sorted(copied.items()))}
    (root / 'runtime.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    print('Bundled', len(copied), 'Windows DLLs')


if __name__ == '__main__':
    main()
