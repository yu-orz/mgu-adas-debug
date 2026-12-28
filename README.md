# 運転支援モニター（BMW ID7）

2022年式 BMW X3 G01 LCI（Driving Assistant Professional）を想定したセンター画面用の読み取り専用アプリです。ID は `adas_debug` です。**既定の v0.5.2「ADAS Canvas」は停車中の表示確認用です。** 英語タイトルと青一色（#0066FF、1600×520）のみを表示します。ボタン・アプリ固有の信号宣言・購読・走行データ記録はありません。SDK 用の基盤宣言は残ります。

## 最初に確認すること

1. 停車中に起動し、タイトルと青い面が両方出るか、いったん閉じて開き直しても出るかを確認します。下の画像は別ビルドのダッシュボードです。
2. 静的タイトルは `ADAS BOOT v0.5.2`。アプリ開始後は `ADAS v0.5.2` に続いて START、PNG、HANDLE、GRAPHIC、BLUE SENT と進みます。中間の状態は短時間で切り替わります。BLUE SENT は SDK の画像設定が成功した段階です。青が見えない場合は、タイトルの全文とログを照合します。
3. `DISPLAY ERROR` の後ろは PNG（画像生成）、FILE（保存）、HANDLE（リソース登録・取得）、GRAPHIC（画像設定）、RELEASE（古い画像の解放）です。応答が4秒を超えてもエラーを出します。START ERROR は初期化失敗、SAFE MODE は連続失敗による保護動作です。タイトル自体も出ない場合は Store の導入結果と `data/adas_debug.log` の starting、entry point、mapped entry、ADAS canvas probe、initialized、entry resources、open entry state、ADAS first frame sent、警告・エラーを確認します。RHMI の作成や画面オープン以前の失敗はタイトルだけでは追えません。
4. 青い面の確認後に、同じ ID の v0.5.3 ダッシュボード版に更新します。両版は同時にインストールできません。信号宣言はビルド時に固定されるため、画面内の操作で切り替える機能はありません。ローカルでは `python3 tools/dashboard.py` で別途生成します。ブランチ配布で復元する場合は [dashboard.json](apps/adas_debug/dashboard.json) の内容を [app.json](apps/adas_debug/app.json) に反映して配布します。

[公開32本の比較表、kit の差分と変更根拠](docs/canvas-comparison.md)

## ダッシュボード版 v0.5.3

![模擬信号。自車41 km/h、車間28.5 m、右逸脱、ブレーキ2段の例](docs/dashboard.png)

**画像は模擬通知です。実車での受信・精度は未確認です。** 図は推定を含み、更新の遅れや誤認があります。運転判断には周囲の状況、道路標識、車両の純正表示を使ってください。空欄は安全や車両不在を保証しません。

## ダッシュボードの操作と消去

起動直後に「開始」を押す案内と、開始・停止ボタンが表示されます。「開始」で通知購読とローカル記録を開始し、前回の記録を上書きします。「停止」、画面移動、フォーカス喪失で解除し、手動で再開します。車両信号の取得要求、設定変更、車両制御、診断、メーター・HUDへの描画は行いません。

下段は信号別の状態と通知回数です。「対象外」はビルド後の宣言なし、「失敗」は購読設定やスキーマの確認失敗、「待機」は初回通知待ち、「通知のみ」は読める項目なしです。「解除未確認・再開不可」が出た場合は試験を中止してください。

受信時刻を単調時計で管理し、次の期限に達した値と連動する図を次の描画時（約333 ms間隔）に消します。読み取れない通知も前の値を置き換えます。変化時しか配信されない信号は、値が一定でも消えることがあります。

- 500 msでブレーキ段、1秒でスイッチ、gapX、車種、境界、隣車線、物体、LCA、カメラ灯色が失効します。ブレーキはサービス喪失通知も監視します。
- 1.5秒でgap、車速、横方向、カメラ標識、信号機表示、10秒でその他の信号が失効します。別の有効な出典がある項目は切り替えます。

## 信号と推定の根拠

[宣言](apps/adas_debug/dashboard.json)と[購読一覧](apps/adas_debug/feeds.js)に完全な名前があります。下記は公開実装で読んでいる項目と当アプリの表示規則です。公開例にも未走行の実装や記録再生用の処理があります。

| 表示 | 受信項目と規則 |
| --- | --- |
| ブレーキ | 隣の `mgu-brake-indicator` の indicator.js / controller.js と同じインスタンス1の通知と availability 監視。Powertrain.InformationVehicleDrive.dummy2 は車載スキーマの BLS_MINUS_BETAETIGUNG / KEINE_BLS_MINUS_BETAETIGUNG と対応する数値だけを使用。VehicleStabilizationManagement.StabilizationManagement.statusBrakingDriver は UInt8・6ビット限定。[BimmerVision][brake]に基づき16～31の下位3ビットが1/3/7なら相対1/2/3段。スイッチ不明なら非表示、オフは消灯、オンで正の段なしならランプのみ。下段はスイッチ／段の生値。油圧、踏力、実際の灯火や自動制動の判定はできません。 |
| 先行車 | [Cluster+][gap-code]・[Zeiger][zeiger-code]に従い DataFrontVehicle.frontVehicleGapX が1～4089なら **gapX ÷ 16 m** を優先。物体ID≧250、品質2/15や無効名を除外。次に GapVehicleDrivingAhead.gapVehicleDrivingAhead が1～249かつ測定状態1～4なら **gap m**。小数1桁まで表示。両方無効で距離または測定状態が0なら「なし」、ほかは「不明」。車種は DataFrontVehicleExtended.frontVehicleExtendedObjectType の生値。ADV 距離は別の assistedDrivingViewACCTargetDistance 生値で倍率不明。 |
| 自車速度・制限 | [Cluster Redline][redline]の Vehicle2.statusCarSpeed2.speedVehicleCentreOfGravity ÷ 64 km/h。制限は TrafficSignRecognition のクラス／単位／有効状態を併記。有効1、クラス1～30（29以外）、単位0/1でクラス×5。[Speed Shift][shift]の1.5.0走行記録と[idv7lol][idv]にkm/hの例あり。単位1のmphと全クラスの対応は未確認。 |
| ACC | [G01報告][acc]・[Zeiger][zeiger-code]・[Cluster Layouts][adv-code]を参照。functionalLibraryData.activeCruiseControl.symbolACC または直接値1/trueで表示オン、0/false/LDM_CAR_OFFでオフ。設定速はDisplayDataServer2のldmSetSpeedValue（色OFFを除く）、従来のcruiseCtrlSpeedHUD、ADVのassistedDrivingViewDispXcc（状態0を除く）の順に1～399の生値を表示。単位未確認。XCCはassistedDrivingViewStateXcc。設定車間はbars、accBarsHUD、assistedDrivingViewDispGapChoiceの順。制御中かは不明。 |
| 車線 | [BimmerVisionの再生処理][perception]・[F40 Widgetsの公開ミラー][f40]の LaneBoundaries.laneBoundaryFront を参照。最大4境界のpointSegment1.yのうち左右それぞれ0に近いものを採用。存在確率0.35以上、絶対値6以下、無効フラグ等を確認。負が左、正が右という仮定は[Speed Shift][shift]のG01記録に基づきます。生値はy／type。type 1・3、破線名、指定範囲のマーキング長は破線扱い。遠近・線間隔は図示用に制限。灰色点線は未受信時も残るガイドです。隣は[LanesDetection][lanes]のlaneLeft/Rightの種類／存在確率です。 |
| 操舵支援・逸脱 | [Cluster Layouts][adv-code]のADV横方向通知のlsaStateが5、12～20、FOLLOW等なら作動推定。受信した境界を緑、通常は白、LCAのdirectionLaneDepartureWarningの方向は橙で強調（0なし、1左、2右、3両側）。色はアプリの規則です。変更はstatusLaneChangeWarningLeft/Right生値。正値やWARNING名を橙にします。操舵角とヨーは[既存の2通知][motion]の直接数値だけで単位未確認です。 |
| 周辺物体 | [Cluster Layouts][adv-code]のsuAARObjectList内のobjectPosition.x/y、objectPrediction.laneAssignment、objectProperties.brakeLightを読みます。物体数は走査内のIDと位置がある項目数。LEFT/EGO/RIGHT（2/3/4）ごとに0≦x＜20000の最小xを車の記号で表示。車種やACC追従対象の同定はできません。x×0.01を図の縮尺にだけ仮使用。自車線はgap系優先、判定不明時のみ物体位置で補完。灯2/3/ONは赤。生値を併記し、IDは保存しません。 |
| 信号機 | [Green Light Alert][lights]のdisplayForesight.dispForesightEventの10～18を予測なし・不確実・赤・赤黄・黄・青・青点滅・右矢印として推定。RecognitionTrafficLightCameraのtrafficLightColorとqualityRecognitionTrafficLightは最新の生値だけです。自車に適用される灯器や発進可否は判定しません。 |
| カメラ標識 | [Cluster Redline][redline]のTrafficSignRecognitionFrontCamera.trafficSignから最大2件のtypeを表示。先頭の既知名には日本語を付けます。DS_CHILDRENは公開観測例あり。停止・譲れ・信号機あり・追越禁止等は[F40 Widgets][f40]と[Speed Shift][shift]を参考にした候補で、対象車の列挙名は未確認。数値コードは生値のみ。制限速度には流用しません。 |

Speed Shiftの公開mainではREADMEに2024 G01の記録がありますが、記載のapps/muse_shift_bar/main.jsは見当たらず、購読名や距離計算は他のソースと照合しました。ADV横方向だけから境界座標や純正の緑／橙を得る根拠は見つかりませんでした。道路曲率、車線横断の瞬間、ACC対象IDと物体の対応、後側方の死角、前方衝突警告・AEB作動は未判定です。車載カタログ未入手のため宣言不可と確定した信号はありません。未宣言の警告トリガー等は確実な通知名やデコード例が不足しています。

## MGU Storeでの配布

**ブランチからビルドできる構成です。実車のStoreでのインストールと起動は未確認です。** [Storeのブランチ配布仕様](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md#3-repo-tree)に合わせ、ブレーキインジケータと同じ方式で `mgu-repo.json`、アイコン、ビルダーとランタイムを同梱しました。外部のDPFツールキットとcluster-renderは不要です。

1. この変更一式がGitHub上の対象ブランチに反映されていることを確認します。ローカルの未コミット変更はStoreから取得できません。
2. Storeの **Sources → Add source** で `yu-orz/mgu-adas-debug` を追加し、**Branch** で対象ブランチを選択します。
3. 一覧を更新し、ID7の「ADAS Canvas」0.5.2を選びます。車載側にPythonビルド環境と互換性のある純正アプリ由来のSDKが必要です。BMWのSDKや実車カタログはリポジトリに含めません。

ダッシュボード版の全信号はインスタンス1です。ACCを含む20信号（18インターフェース）はすべて任意です。宣言は [dashboard.json](apps/adas_debug/dashboard.json) にあります。ビルド時に車載カタログを参照できる場合は信号を絞り込みます。カタログがない場合は20信号がマニフェストに残ります。宣言と実車での許可・配信は個別に確認してください。

ダッシュボード版では送信成功時に `ADAS v0.5.3 DASH SENT` と表示します。「対象の信号がありません」ならビルド後の対象は0件で、開始を押しても前回ログは消えません。「すべての信号の購読に失敗」なら、宣言はありますが購読できていません。ログの `ADAS declared feeds` に対象数が出ます。

## ダッシュボードの実車確認

### 1. 停車中（Pレンジ）

1. 停車中にインストールし、タイトルとボタン、各欄の日本語、欠けやちらつき、純正表示への干渉を確認します。起動だけでは購読が始まらないことを確認します。
2. 「開始」を押し、各欄の生値と下部の状態を記録します。未受信と先行車「なし」を区別します。通知が自然に途絶した欄で各期限後に値と図が消えることを確認します。
3. 停車中にブレーキのオン／オフと段の生値、解除時のバー消去を確認します。「停止」と別画面への移動をそれぞれ試し、再表示時に値が残らず、カウントと記録が止まることを確認します。手動再開で二重購読がないか確認します。表示干渉、停止不能、解除エラーがあれば走行確認には進みません。

### 2. 走行中（同乗者が確認）

1. 出発前に停車したまま「開始」を押します。運転者は画面の操作や記録をせず、同乗者が通常走行で自然に得られる変化を確認します。アプリに車速・シフトによる起動制限はありません。
2. 同乗者は先行車の出入りと図の動き、純正ACC表示・設定段数、道路標識と標識値、車速と設定速の単位、gapX÷16とgapの整合、車線の左右と線種、隣車両の割当、支援と警告の生値、標識・信号機の誤認、操舵角とヨーの符号を照合します。試験のために車間を詰めたり、警告を誘発したりしません。
3. 安全な場所に停車して「停止」し、ログと観察結果を照合します。次の「開始」で前回ログが置き換わります。

## 記録と未確認事項

- `data/adas-capture.json` に信号ごとに250 ms以上の間隔で最大16件、合計64 KiB以内を記録します。上限に収まる最新の連続した記録を残します。約2秒ごとと停止時に保存します。通知回数と保存件数は異なります。許可した生値と抽出結果、受信時刻と信号名だけを記録し、車両・物体IDや通知全体は保存しません。保存失敗時は購読を停止します。
- 対象車の配信有無、値の型、無効コード、単位と倍率、標識クラス、ACCの意味は未確認です。初回通知、スリープ復帰、送信元の再起動、ネイティブ処理の応答停止も要確認です。自動再購読はありません。
- キャンバス用の日本語字形は同梱しています。実機フォントによってタイトルやボタンの日本語が表示されない可能性があります。実機のPNGリソース書き込み権限、描画負荷、純正警告との表示優先順位も未確認です。

## オフライン検証

Python 3.12とNode.jsを使い、リポジトリ直下で実行します。SDKや実車は不要です。`test/store.py` はStore用tgzを展開し、模擬SDKで `package.json` のエントリーから同梱ランタイムとアプリを起動します。

```sh
node test/capture.test.js
python3 test/store.py
python3 vendor/mgu-kit/tools/build.py --omit-sdk adas_debug
python3 tools/dashboard.py
node test/native-wire.js dist/dashboard/dist/adas_debug
node test/preview.js dist/dashboard/dist/adas_debug
```

Store向け出力は `dist/adas_debug@0.5.2.tgz` と `dist/dashboard/dist/adas_debug@0.5.3.tgz` です。SDK非同梱のため、同時生成される `.mgu` 単体での導入は想定していません。最後の2テストはビルド直後の作業ディレクトリに模擬設定と画像を作ります。再実行時はビルドからやり直してください。起動直後の画像は `dist/dashboard/dist/adas_debug/preview/idle.png`、受信例は `dist/dashboard/dist/adas_debug/preview/received.png` です。

文字を追加するときはPillowとNoto Sans CJK JP Boldを用意し、`python3 tools/assets.py` で字形とアイコンを再生成します。通常のビルドには不要です。

## 参考資料

信号選定の参考にした公開例は [G01のACC報告][acc]、[Zeigerのフィールド][zeiger-code]、[車間信号][gap-code]、[標識の換算例][sign]、[操舵・ヨー][motion]、[ADV][adv-code] です。対象車での動作を保証するものではありません。

同梱した [mgu-kit](https://github.com/chyiz/mgu-kit) はブレーキインジケータ経由のMIT版を基に、ID7キャンバス、通知購読、初期化失敗時の解除、必須信号の確認、起動中の呼び出し処理、セーフモード表示を変更しました。[ライセンス](apps/adas_debug/LICENSE)と[字形の通知](apps/adas_debug/NOTICE)をパッケージに含めます。

[acc]: https://github.com/robertnisipeanu/idrive-apps/issues/142
[sign]: https://github.com/jsbaughman/apps/blob/2f0fd43556c35e1785f57a532cc84cbd74fc985a/shared/limit_sign.js
[zeiger-code]: https://github.com/vucko-adv/apps/blob/8348aac4a6977fe6aac8940263624ac705d7f36e/shared/hud.js
[gap-code]: https://github.com/chyiz/idrive7-cluster-plus/blob/9738cefa18ad0e04a308b2c6628743607f562994/apps/cluster_metrics/signals.js
[adv-code]: https://github.com/eroobeeroo/idrive7-cluster-info/blob/9c4553532b1f5a1cf1e19d42ad2a614ff0c7f691/apps/cluster_layouts/dap.js
[motion]: https://github.com/eroobeeroo/idrive7-cluster-info/blob/9c4553532b1f5a1cf1e19d42ad2a614ff0c7f691/apps/cluster_layouts/data.js
[brake]: https://github.com/Hexphase/BimmerVision/blob/main/recorder/files/oem-signals.js
[perception]: https://github.com/Hexphase/BimmerVision/blob/main/recorder/files/mobile-web/perception-data.js
[shift]: https://github.com/AnudeepPamidi1/speed-shift
[redline]: https://github.com/jaimeen77-cmyk/apps/blob/b0358cf8c5773da13577f9c3f257a96adf526698/apps/cluster_redline/traffic-signs.js
[idv]: https://github.com/ALMSTRA/idv7lol/blob/0787517dc137abf5d9a971256d3a45fec08a02de/apps/idv7lol/car_extra.js
[f40]: https://github.com/zhanyce/mgu-apps-zh/blob/0a02950644fb74d60bb0c3f7ac02d66721ebb59e/sources/projects/alexbxl666--f40-cluster-widgets/apps/f40_widgets/core.js
[lanes]: https://github.com/Paget96/Paget96-Garage/blob/main/apps/p96_hud/lanemodel.js
[lights]: https://github.com/alexp50/bmw-apps/blob/main/apps/green_light_alert/controller.js
