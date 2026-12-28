"""Stage the full dashboard separately, keeping the Store probe untouched."""
import shutil
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / 'vendor/mgu-kit/tools'))
from build import build_app

stage = root / 'dist/dashboard'
app = stage / 'apps/adas_debug'
shutil.copytree(root / 'apps/adas_debug', app, dirs_exist_ok=True)
shutil.copyfile(app / 'dashboard.json', app / 'app.json')
build_app(str(stage), 'adas_debug', omit_sdk=True)
