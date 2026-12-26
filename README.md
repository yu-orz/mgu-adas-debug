# MGU ADAS Debug — ID7

One read-only center-screen viewer for a 2022 BMW X3 G01 LCI with Driving Assistant Professional. The app has real subscription paths and no demo fallback. No target SDK, catalog or car was used to verify this build.

## Feed declarations and evidence

Each declaration uses instance `1`. `s` means field notification only; `event` means a broadcast. Neither invokes a getter, setter, service method or poll in this app.

| Feed | Exact interface → member | Access | Evidence and displayed values |
| --- | --- | --- | --- |
| ACC display | `de.bmw.infotainment.displaydataserver.DisplayDataServer` → `functionalLibraryData` | `s` | **Same model/year:** [G01 LCI owner report][acc] used `activeCruiseControl` to tell that ACC was shown. Instance/access corroborated by the pinned toolkit `kit/runtime/car.js` and [idv7lol manifest][idv7lol]. [Zeiger][zeiger-code] documents `activeCruiseControl.symbolACC`, `.bars`, and `accBarsHUD`. The exact paths accept raw byte-sized codes, a boolean symbol, or the explicitly named `LDM_CAR_OFF`; compatibility with a direct scalar boolean/byte is retained but unverified on the target. No enum mapping or ACC engagement is inferred. |
| Speed-limit sign | `de.bmw.dass.TrafficSignRecognition` → `TrafficSignRecognition` | event | **Other G01 and other cars:** [Speed Shift][speed] reports recognition on a 2024 G01; [sign observer][sign] and [issue #14][sign-issue] identify the exact broadcast and coding from other owners, with instance `1` also reported by [Zeiger's G20 example][zeiger-sign]. Only `presentClassLimitSpeed`, `unitOfMeasurementSpeedLimit` and `presentWithdrawalLimitSpeed`; recognized class × 5 is displayed with explicit unit and present status, otherwise raw codes. |
| Lead gap | `de.bmw.dass.GapVehicleAhead` → `GapVehicleDrivingAhead` | `s` | **Sender on the target unverified:** [Zeiger manifest][zeiger-manifest], [field names][zeiger-code] and [Cluster Plus instance `1` and callbacks][gap-code]. Only raw `gapVehicleDrivingAhead` and `statusMeasurementVehicleDrivingAhead`. |
| Front vehicle | `de.bmw.dass.GapVehicleAhead` → `DataFrontVehicle` | `s` | **Sender on the target unverified:** same sources as lead gap. Only raw `frontVehicleGapX`; no object identifiers, inferred distance, closing speed or warnings. |
| Steering | `de.bmw.chassis.SteeringAngle` → `ActualSteeringAngleDriver` | `s` | **Sender on the target unverified:** [Cluster Layouts manifest][adv-manifest] and [callbacks][motion]. A direct numeric scalar is shown raw; structured callbacks count as receipts only. |
| Yaw | `de.bmw.infotainment.vehicle.CDS2` → `statusYawVelocityVehicle` | `s` | **Sender on the target unverified:** [Cluster Layouts manifest][adv-manifest] and [callbacks][motion]. Same raw/receipt policy as steering; no scale or units asserted. |
| ADV function | `de.bmw.dass.AssistedDrivingViewFunctionInput` → `assistedDrivingViewFunctionInputIbVip` | event | **Sender unverified:** [Cluster Layouts manifest][adv-manifest] and [instance/callbacks][adv-code], explicitly not observed by that G05 author. Receipt only. |
| ADV lateral | `de.bmw.dass.pad.communication.AssistedDrivingViewLateralFunctionInput` → `lateralFunctionInputAssistedDrivingView` | event | **Sender unverified:** same Cluster Layouts precedent. Receipt only; not verified lane-line geometry. |
| ADV lateral collision | `de.bmw.dass.driverassistanceapplications.AssistedDrivingViewLateralCollisionAvoidance` → `assistedDrivingViewLcaInput` | event | **Sender unverified:** same Cluster Layouts precedent. Receipt only; no alert fields read. |
| ADV object list | `de.bmw.dass.pad.communication.ObjectListSuAAR` → `suAARObjectList` | event | **Sender unverified:** same Cluster Layouts precedent. Receipt only; no object fields read. |

[Speed Shift 1.5.0][speed] reports lane markings and a vehicle ahead on its **2024 G01**, but its public docs and Store manifest do not disclose the exact lane-line interface/member. The ADV lateral candidate is not proof that it supplies that data. Live traffic-light color was not observed in that report; its old `TrafficSignDisplayControl` path was also silent. Neither is declared here. The reported 29-subscription/14-received road log has not been independently sourced; it was not used to choose identifiers. No standstill result can confirm lane marks, calibrated gap or in-motion behavior.

[acc]: https://github.com/robertnisipeanu/idrive-apps/issues/142
[idv7lol]: https://github.com/ALMSTRA/idv7lol/blob/6b774c8cd39230e25e807c95b160b3101326b019/apps/idv7lol/app.json
[sign]: https://github.com/jsbaughman/apps/blob/2f0fd43556c35e1785f57a532cc84cbd74fc985a/shared/limit_sign.js
[sign-issue]: https://github.com/jsbaughman/apps/issues/14
[speed]: https://github.com/AnudeepPamidi1/speed-shift/blob/47d9d075b1445f8fbad9a273740842a1b5144c5e/README.md
[zeiger-sign]: https://github.com/vucko-adv/apps/blob/8348aac4a6977fe6aac8940263624ac705d7f36e/apps/zeiger/README.md
[zeiger-manifest]: https://github.com/vucko-adv/apps/blob/8348aac4a6977fe6aac8940263624ac705d7f36e/apps/zeiger/app.json
[zeiger-code]: https://github.com/vucko-adv/apps/blob/8348aac4a6977fe6aac8940263624ac705d7f36e/shared/hud.js
[gap-code]: https://github.com/chyiz/idrive7-cluster-plus/blob/9738cefa18ad0e04a308b2c6628743607f562994/apps/cluster_metrics/signals.js
[adv-manifest]: https://github.com/eroobeeroo/idrive7-cluster-info/blob/9c4553532b1f5a1cf1e19d42ad2a614ff0c7f691/apps/cluster_layouts/app.json
[adv-code]: https://github.com/eroobeeroo/idrive7-cluster-info/blob/9c4553532b1f5a1cf1e19d42ad2a614ff0c7f691/apps/cluster_layouts/dap.js
[motion]: https://github.com/eroobeeroo/idrive7-cluster-info/blob/9c4553532b1f5a1cf1e19d42ad2a614ff0c7f691/apps/cluster_layouts/data.js

## What the screen and log mean

- Start manually on the visible, focused ID7 screen. Stop, leaving/covering the screen or toolkit panic cancels capture. Opening the screen does not start or resume capture. The screen updates at 3 Hz.
- **Subscribing** means setup is running. **Awaiting first event** means registration returned, not that a provider is present or publishes. A change-only notifier may never send an initial value. **Setup failed** is separate per feed; ordinary rejection doesn't stop the others. **Not packaged** means the app manifest lacks the exact declaration and no attempt was made. Each row shows usable callbacks / all callbacks. **Stale** means no usable payload for at least ten seconds; a quiet change-only signal can become stale without losing its provider. **Last** after Stop is historical, not live. An unusable callback is distinct from silence. A received candidate only establishes that the callback ran with a payload, not the source's function or payload meaning.
- The toolkit's `signals.proxy` + `signals.on` path uses one proxy per interface and does not call `watch()` or its initial getter. The build overlay closes a constructed proxy if its initialization fails; verified cleanup leaves that feed failed without stopping the others. If shutdown throws or rejects, the session stops and the screen reports that cleanup is unconfirmed and restart is blocked. Late callbacks are ignored. There is no native cancellation timeout: a hung init, subscription or shutdown can tie up the toolkit's queue and leave the screen stopping. Software RHMI rendering is used without the toolkit's optional clock/controller watches. No vehicle commands, ECU/CAN access, HUD/cluster overlay, scanning, alerts, or network export is implemented.
- `adas-capture.json` is replaced in private app `data/` with mode `0600`. It retains at most 32 sampled records per feed (320 total, file cap 64 KiB). Each feed's log samples at most once per 250 ms while its on-screen counters track every callback. The file stores app-clock receipt milliseconds, fixed source identifiers and the allowlisted scalar values only; receipt-only rows have empty value objects. No vehicle/object IDs, GPS, images, raw objects or SDK paths/errors are saved. Batches flush about every two seconds and on Stop; an abrupt exit may lose pending records. Start replaces the last session's file. There is no fallback path: the pinned installer gives `data/` to MainApp UID `12201` and the app's group, with mode `0770`; the directory must match the app path and permitted ownership. A stale temp file is recovered on the next Start only if it is at least 30 seconds old and is a private, singly linked regular file owned by this app. A recent or unexpected temp path (including a symlink) is left alone and causes a clear log error.

## Offline verification

Run `node test/capture.test.js` with Node.js and `/tmp/opencode` available. The app source targets Node.js 8.7+. For a preview, use an authorized local DPF toolkit checkout containing `d2d03a711b9f5a39db8497f40cd22cbcaa213baf`. Run from this repo with Bash and Python 3.12:

```sh
set -euo pipefail
KIT=/absolute/path/to/local/mgu-dpf-status
REV=d2d03a711b9f5a39db8497f40cd22cbcaa213baf
STAGE=$(mktemp -d /tmp/opencode/adas-debug.XXXXXXXX)
git -C "$KIT" archive "$REV" kit/platform kit/runtime kit/localization kit/tools \
  LICENSE NOTICE.zh-CN.md | tar -x -C "$STAGE"
mkdir -p "$STAGE/apps/adas_debug"
cp apps/adas_debug/app.json apps/adas_debug/*.js "$STAGE/apps/adas_debug/"
cp "$STAGE/LICENSE" "$STAGE/apps/adas_debug/LICENSE"
cp "$STAGE/NOTICE.zh-CN.md" "$STAGE/apps/adas_debug/NOTICE"
python3.12 tools/build_id7.py "$STAGE" --preview-only
node test/preview.js "$STAGE" "$STAGE/dist/adas_debug" "$STAGE/preview"
node test/native-wire.js "$STAGE/dist/adas_debug"
```

The overlay never modifies the toolkit checkout. Fake transport is injected only in tests. Preview images use synthetic data and require no BMW SDK, catalog or car. The native regression loads the preview's packaged toolkit and uses a fake binding and synthetic config files; run it on a fresh SDK-free stage. It checks that a rejected `init()` closes the constructed handle exactly once and that a failed close blocks restart. This does not verify BMW's native cleanup behavior. The wrapper refuses to use a stage with existing `.mgu` or `.tgz` archives, even in preview mode. Use a fresh external stage rather than reusing old package outputs.

### Package permission limits

For packaging QA in the external overlay, put inert dummy `index.js` and `package.json` files in `$STAGE/oap-sdk`, then run `python3.12 tools/build_id7.py "$STAGE"`. Never install those artifacts. A future authorized operator can instead link their authorized local **ID7** SDK into a new overlay and use:

```sh
python3.12 tools/build_id7.py "$STAGE" --catalog /private/path/to/authorized-local-catalog.json
```

Without `--catalog`, the wrapper builds the declared superset and never reads a host catalog. With it, the wrapper requires ACC instance `1` with its notifier and runs the pinned toolkit's ordinary catalog fit, which reports excluded optional requests. The catalog is not copied into the app or archives. A fitted app attempts only the declarations that survive in its package manifest. Both forms output only ID7 layouts. SDK-containing archives must stay private and neither form is approval to install. The fit has only been checked with synthetic metadata, not an OEM catalog.

The offline package's permissions are **requests**, not target grants. Only ACC is mandatory in `app.json`; other telemetry interfaces are marked optional for the standard toolkit. Optional metadata is not a promise that the target installer can drop an individual missing member from an otherwise-present interface. The normal catalog/permission generator can reject the package for a missing interface, instance, notifier or broadcast. If that happens, stop and have the exact supported declarations reviewed for a narrower package through the normal tooling. Do not fabricate a definition or bypass permissions.

### Separately approved parked trial

Before trial, review the exact source revision and installable local artifact and get separate owner approval for both and the scope below. Confirm the target catalog and grants for the declared instance and members using authorized standard tooling; do not acquire a private catalog for this repo. Keep the car parked in P throughout; the app does not enforce gear or speed.

1. Open the center-screen app and verify there are no subscriptions until Start. Press Start once and record which registrations fail, stay silent, or receive callbacks; counters and the local file should agree with the sampling policy. Silence remains inconclusive.
2. Check Stop and leaving the foreground separately. Verify no further accepted callbacks or log changes after cleanup (one final pending batch can be written on Stop). Reopening must require another Start. Stop the trial if cleanup fails or normal HMI behavior is affected.
3. Do not induce ACC activation, drive, test collision/lane alerts or seek signs or leading vehicles for this trial. The check cannot establish road readiness, live lane geometry, ACC control semantics or calibrated units.

The toolkit is based on [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) (MIT). The overlay preserves its licenses and translation notice. Public projects above are cited for interface facts and observations, not copied code or drawings. No OEM SDK, toolkit or catalog is vendored.
