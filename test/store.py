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


def preview(output, scenario):
    stage = output.parent / scenario
    stage.mkdir()
    (stage / "data").mkdir(mode=0o700)
    with tarfile.open(output) as archive:
        archive.extractall(stage, filter="data")
    source = stage / "source"
    (stage / "package").rename(source)
    shutil.copytree(source / "rhmiData", stage / "rhmiData")
    subprocess.run(["node", root / "test/store-preview.js", stage, scenario], check=True, timeout=10)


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
        assert archive.extractfile('package/' + package['main']).read() == (app / 'main.js').read_bytes()
        assert package['version'] == spec['version']
        for name in ('kit/signals.js', 'glyphs.pack', 'dashboard.js', 'LICENSE', 'NOTICE'):
            assert 'package/javascript/' + name in files
        manifest = json.load(archive.extractfile('package/manifest.json'))
        assert spec['signals'] == {}
        ui = 'package/rhmiData/uiDescriptions/ID7/'
        xml = archive.extractfile(ui + 'application.xml').read()
        assert b'LT_State_Laptimer' in xml and b'LT_Label_1Graphic_Scalable' in xml
        assert b'name="Bar"' not in xml
        for lang in ('ja_JP', 'en_GB'):
            texts = json.load(archive.extractfile('package/rhmiData/variantGroups/Common/texts/' + lang + '.json'))
            assert texts['SID_ADAS_DEBUG_MAIN_TITLE'] == 'ADAS BOOT v' + spec['version']
        assert package['mguAppStartType'] == 'manually'
        assert package['author'] == 'yu-orz'
        assert set(manifest['proxies']).isdisjoint(json.loads((app / 'dashboard.json').read_text())['signals'])
    for scenario in ('blue', 'handle', 'reopen'):
        preview(output, scenario)

    spec = json.loads((app / 'dashboard.json').read_text())
    shutil.copyfile(app / 'dashboard.json', tree / app.relative_to(root) / 'app.json')
    output = tree / build['output'].format(**spec)
    subprocess.run(command, cwd=tree, env=env, check=True)
    with tarfile.open(output) as archive:
        manifest = json.load(archive.extractfile('package/manifest.json'))
        for iface, fields in spec['signals'].items():
            entry = manifest['proxies'][iface]
            assert entry['instances'] == '1' and 'methods' not in entry
            assert entry.get('broadcasts') == fields.get('_broadcasts')
            assert entry.get('attributes', {}) == {k: 's' for k in fields if not k.startswith('_')}
    for scenario in ("full", "glyphs", "graphic", "startup", "safe"):
        preview(output, scenario)
    assert all(fields.get("_optional") for fields in spec["signals"].values())
    acc = "de.bmw.infotainment.displaydataserver.DisplayDataServer"
    speed = "de.bmw.infotainment.vehicle.Vehicle2"
    catalog = {"interfaces": {
        acc: {"fields": {"functionalLibraryData": {"notifier": {"id": 1}}}},
        speed: {"fields": {"statusCarSpeed2": {"notifier": {"id": 2}}}}},
        "instanceIDs": {acc: {"2": 2}, speed: {"1": 1}}}
    for scenario, expected in (("no-acc", {speed}), ("empty", set())):
        (tree / "catalog.json").write_text(json.dumps(catalog))
        subprocess.run(command, cwd=tree, env=env, check=True, stdout=subprocess.PIPE)
        with tarfile.open(output) as archive:
            fitted = json.load(archive.extractfile("package/manifest.json"))
            assert set(fitted["proxies"]).intersection(spec["signals"]) == expected
        preview(output, scenario)
        if scenario == "no-acc":
            del catalog["interfaces"][speed]["fields"]["statusCarSpeed2"]["notifier"]
print('PASS: Store branch tree, ID7 package and notification declarations, SDK omitted')
