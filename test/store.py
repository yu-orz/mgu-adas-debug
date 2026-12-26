"""Exercise the branch build with only the declared inputs and no external SDK."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile

root = Path(__file__).resolve().parents[1]
apps = json.loads((root / 'mgu-repo.json').read_text())['apps']
build = apps['build']
app, = root.glob(apps['path'])
spec = json.loads((app / apps['manifest']).read_text())
assert (app / apps['icon']).stat().st_size < 128 * 1024
with tempfile.TemporaryDirectory() as tmp:
    tree = Path(tmp)
    shutil.copytree(app, tree / app.relative_to(root))
    for folder in build['shared']:
        shutil.copytree(root / folder, tree / folder)
    shutil.copyfile(root / build['python'], tree / build['python'])
    output = tree / build['output'].format(**spec)
    out = tree / 'out'
    out.mkdir()
    env = dict(os.environ, MGU_OUT=str(out), MGU_SOMEIP_CATALOG=str(tree / 'catalog.json'))
    command = [sys.executable, build['python']] + [arg.format(**spec) for arg in build['args']]
    subprocess.run(command, cwd=tree, env=env, check=True)
    assert list(tree.rglob('*.tgz')) == [output]
    with tarfile.open(output) as archive:
        files = archive.getnames()
        assert not any('oap-sdk' in f or 'ID8' in f for f in files)
        package = json.load(archive.extractfile('package/package.json'))
        assert package['mguHmi'] == ['ID7'] and package['name'] == spec['id']
        assert 'package/' + package['main'] in files
        for name in ('kit/signals.js', 'glyphs.pack', 'dashboard.js', 'LICENSE', 'NOTICE'):
            assert 'package/javascript/' + name in files
        manifest = json.load(archive.extractfile('package/manifest.json'))
        for iface, fields in spec['signals'].items():
            entry = manifest['proxies'][iface]
            assert entry['instances'] == '1' and 'methods' not in entry
            assert entry.get('broadcasts') == fields.get('_broadcasts')
            assert entry.get('attributes', {}) == {k: 's' for k in fields if not k.startswith('_')}
    acc, = [i for i, fields in spec["signals"].items() if "_optional" not in fields]
    catalog = {"interfaces": {acc: {"fields": {"functionalLibraryData": {"notifier": {"id": 1}}}}},
               "instanceIDs": {acc: {"1": 1}}}
    catalog_file = tree / "catalog.json"
    catalog_file.write_text(json.dumps(catalog))
    subprocess.run(command, cwd=tree, env=env, check=True, stdout=subprocess.PIPE)
    with tarfile.open(output) as archive:
        fitted = json.load(archive.extractfile("package/manifest.json"))
        assert set(fitted["proxies"]).intersection(spec["signals"]) == {acc}
    catalog["instanceIDs"][acc] = {"2": 2}
    catalog_file.write_text(json.dumps(catalog))
    failed = subprocess.run(command, cwd=tree, env=env, stderr=subprocess.PIPE)
    assert failed.returncode and b"Missing required instance" in failed.stderr
print('PASS: Store branch tree, ID7 package and notification declarations, SDK omitted')
