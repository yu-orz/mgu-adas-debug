"""Build only adas_debug in an external, disposable toolkit overlay."""
import argparse
import json
import os
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", type=Path)
    parser.add_argument("--preview-only", action="store_true")
    parser.add_argument("--catalog", type=Path, help="explicit authorized local catalog for the toolkit's normal fit")
    args = parser.parse_args()
    stage = args.stage.resolve()
    if any((parent / ".git").exists() for parent in (stage, *stage.parents)):
        parser.error("Use a disposable stage outside all Git worktrees.")
    if not (stage / "apps" / "adas_debug" / "app.json").is_file():
        parser.error("Stage the adas_debug source first.")
    dist = stage / "dist"
    if dist.is_symlink() or any(entry.name.endswith((".mgu", ".tgz")) for entry in dist.glob("*")):
        parser.error("Stale package archives or linked dist; use a new disposable stage.")
    builder = stage / "kit" / "tools" / "build.py"
    source = builder.read_text(encoding="utf-8")
    # The pinned toolkit ignores mguHmi during archive assembly. Limit the three
    # packaged RHMI lists to ID7 without editing the toolkit on disk.
    for old, new in (
        ("for h in ('ID7', 'ID8')]", "for h in ('ID7',)]"),
        ("'hmi': ['ID7', 'ID8'], 'brands': ['BMW']", "'hmi': ['ID7'], 'brands': ['BMW']"),
        ("for h, x, d in (('ID7', xml, uidesc), ('ID8', xml8, uidesc8)):",
         "for h, x, d in (('ID7', xml, uidesc),):"),
    ):
        if source.count(old) != 1:
            parser.error("Unexpected toolkit builder; use the revision pinned in README.md.")
        source = source.replace(old, new)
    # Never look up a host/unit catalog implicitly. An authorized local path is
    # input only; the pinned toolkit still does the standard fit and ACL checks.
    catalog = stage / "no-catalog-for-build"
    if args.catalog is not None:
        catalog = args.catalog.resolve()
        acc = "de.bmw.infotainment.displaydataserver.DisplayDataServer"
        try:
            with catalog.open(encoding="utf-8") as f:
                db = json.load(f)
            has_acc = (db["instanceIDs"][acc].get("1")
                       and db["interfaces"][acc]["fields"]["functionalLibraryData"]["notifier"])
        except (OSError, ValueError, AttributeError, KeyError, TypeError):
            has_acc = False
        if not has_acc:
            parser.error("Authorized catalog must identify ACC instance 1 and its functionalLibraryData notifier.")
    elif catalog.exists():
        parser.error("Use a clean stage with no implicit catalog.")
    os.environ["MGU_SOMEIP_CATALOG"] = str(catalog)
    env = {"__name__": "adas_debug_builder", "__file__": str(builder)}
    exec(compile(source, str(builder), "exec"), env)
    base_manifest = env["manifest_for"]

    def manifest_for(spec):
        manifest = base_manifest(spec)
        for name in ("CLOCK_IFACE", "CCU_IFACE"):
            manifest["proxies"].pop(env[name], None)
        return manifest

    env["manifest_for"] = manifest_for
    env["build"]("adas_debug", preview_only=args.preview_only)


if __name__ == "__main__":
    main()
