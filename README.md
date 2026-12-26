# 運転支援モニター（BMW ID7）

2022年式 BMW X3 G01 LCI（Driving Assistant Professional）を想定したセンター画面用アプリです。左から、先行車と自車の位置関係、ACC表示と設定車間、制限速度標識、操舵角とヨーを表示します。アプリIDは `adas_debug` のままです。

![模擬信号による画面例。先行車あり、ACC表示オン、設定車間3段、制限速度50 km/h](docs/dashboard.png)

上図はテスト用の模擬信号です。実行時は受信した信号だけを使います。**推定値には誤判定や遅れがあります。** 運転判断には実際の道路標識、周囲の状況、車両の純正表示を使ってください。

## 操作と表示

「開始」で通知の購読とローカル記録を開始します。画面は毎秒約3回更新します。「停止」、画面移動、フォーカス喪失で購読を解除し、再表示しても自動再開しません。車両信号は読み取り専用で、値の取得要求、設定変更、車両制御、メーター・HUDへの描画は行いません。

| 表示 | 推定規則と生値の読み方 |
| --- | --- |
| 先行車・車間 | `gapVehicleDrivingAhead` を gap、`frontVehicleGapX` を gapX として表示。正値なら「あり」、0なら「なし」と仮定します。65535は欠損候補として判定から除外します。使える値がない場合と0・正値が混在する場合は「不明」です。 |
| 車の位置 | gapXを優先し、使えなければgapを使います。生値0～200を図の間隔に割り当て、200以上で上限とします。単位も両信号の倍率の関係も未確認です。メートル換算はしません。「測定状態」は `statusMeasurementVehicleDrivingAhead` の生値で、判定には使いません。 |
| ACC | `activeCruiseControl.symbolACC` または直接の値が1・trueなら表示オン、0・false・`LDM_CAR_OFF` ならオフ、ほかは不明です。ACCの制御介入や追従中かどうかは判定できません。 |
| 設定車間 | `activeCruiseControl.bars` を優先し、なければ `accBarsHUD` を使います。0～4を段数として点灯し、範囲外は生値だけを示します。前方の実測車間とは別です。 |
| 制限速度 | 下段の生値はクラス／単位／有効状態の順です。`presentWithdrawalLimitSpeed=1`、クラス1～30（29を除く）のとき、`presentClassLimitSpeed × 5` を表示します。`unitOfMeasurementSpeedLimit` は0をkm/h、1をmphと推定します。条件外は標識の数値を消します。 |
| 操舵角・ヨー | 直接届いた数値を符号付きで小数第2位まで表示し、下段に生値を併記します。バーは中央が0、負は左、正は右です。仮の表示範囲は操舵角±180、ヨー±30です。実際の旋回方向・単位・倍率は未確認です。構造体の通知は「通知のみ」とします。 |

**信号ごとに10秒以上更新がなければ数値と連動する図を消します。** 読み取れない通知が来た場合や停止時も古い値を残しません。gapとgapXの片方だけが途絶した場合は、残る新しい値で判定します。変化時のみ通知する信号でも「途絶」になり得ます。再受信で表示が戻ります。

下部の小さい文字は購読状態と受信回数です。「待機」は登録後の初回通知待ち、「対象外」はパッケージに宣言なし、「失敗」は購読設定失敗です。ADV、横方向、LCA、物体は通知の有無だけを扱い、車線・衝突・物体の判定には使いません。「解除未確認・再開不可」が出た場合は試験を中止してください。

## MGU Storeでの配布

**ブランチからビルドできる構成です。実車のStoreでのインストールと起動は未確認です。** [Storeのブランチ配布仕様](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md#3-repo-tree)に合わせ、ブレーキインジケータと同じ方式で `mgu-repo.json`、アイコン、ビルダーとランタイムを同梱しました。外部のDPFツールキットとcluster-renderは不要です。

1. この変更一式がGitHub上の対象ブランチに反映されていることを確認します。ローカルの未コミット変更はStoreから取得できません。
2. Storeの **Sources → Add source** で `yu-orz/mgu-adas-debug` を追加し、**Branch** で対象ブランチを選択します。
3. 一覧を更新し、ID7の「運転支援モニター」0.4.0を選びます。車載側にPythonビルド環境と互換性のある純正アプリ由来のSDKが必要です。BMWのSDKや実車カタログはリポジトリに含めません。

全信号はインスタンス1です。ACCの `DisplayDataServer.functionalLibraryData` 通知が必須で、他の信号は任意です。宣言は [app.json](apps/adas_debug/app.json) にあります。ビルド時に車載カタログを参照できる場合は任意信号を絞り込みます。宣言と実車での許可・配信は個別に確認してください。

## 実車確認

### 1. 停車中（Pレンジ）

1. 停車中にインストールし、タイトルとボタン、各欄の日本語、欠けやちらつき、純正表示への干渉を確認します。起動だけでは購読が始まらないことを確認します。
2. 「開始」を押し、各欄の生値と下部の状態を記録します。未受信と先行車「なし」を区別します。通知が自然に途絶した欄で約10秒後に値と図が消えることを確認します。
3. 「停止」と別画面への移動をそれぞれ試し、再表示時に値が残らず、カウントと記録が止まることを確認します。手動再開で二重購読がないか確認します。表示干渉、停止不能、解除エラーがあれば走行確認には進みません。

### 2. 走行中（同乗者が確認）

1. 出発前に停車したまま「開始」を押します。運転者は画面の操作や記録をせず、同乗者が通常走行で自然に得られる変化を確認します。アプリに車速・シフトによる起動制限はありません。
2. 同乗者は先行車の出入りと図の動き、純正ACC表示・設定段数、道路標識と標識値、カーブでの操舵角とヨーの符号を照合します。試験のために車間を詰めたり、警告を誘発したりしません。
3. 安全な場所に停車して「停止」し、ログと観察結果を照合します。次の「開始」で前回ログが置き換わります。

## 記録と未確認事項

- `data/adas-capture.json` に信号ごとに250 ms以上の間隔で最大32件、合計64 KiB以内を記録します。約2秒ごとと停止時に保存します。通知回数と保存件数は異なります。許可した生値、受信時刻と信号名だけを記録し、車両・物体IDや通知全体は保存しません。保存失敗時は購読を停止します。
- 対象車の配信有無、値の型、無効コード、単位と倍率、標識クラス、ACCの意味は未確認です。初回通知、スリープ復帰、送信元の再起動、ネイティブ処理の応答停止も要確認です。自動再購読はありません。
- キャンバス用の日本語字形は同梱しています。実機フォントによってタイトルやボタンの日本語が表示されない可能性があります。実機のPNGリソース書き込み権限、描画負荷、純正警告との表示優先順位も未確認です。

## オフライン検証

Python 3.12とNode.jsを使い、リポジトリ直下で実行します。SDKや実車は不要です。

```sh
node test/capture.test.js
python3 test/store.py
python3 vendor/mgu-kit/tools/build.py --omit-sdk adas_debug
node test/native-wire.js dist/adas_debug
node test/preview.js
```

Store向け出力は `dist/adas_debug@0.4.0.tgz` です。SDK非同梱のため、同時生成される `.mgu` 単体での導入は想定していません。最後の2テストはビルド直後の作業ディレクトリに模擬設定と画像を作ります。再実行時はビルドからやり直してください。画面例は `dist/adas_debug/preview/received.png` です。

文字を追加するときはPillowとNoto Sans CJK JP Boldを用意し、`python3 tools/assets.py` で字形とアイコンを再生成します。通常のビルドには不要です。

## 参考資料

信号選定の参考にした公開例は [G01のACC報告][acc]、[Zeigerのフィールド][zeiger-code]、[車間信号][gap-code]、[標識の換算例][sign]、[操舵・ヨー][motion]、[ADV][adv-code] です。対象車での動作を保証するものではありません。

同梱した [mgu-kit](https://github.com/chyiz/mgu-kit) はブレーキインジケータ経由のMIT版を基に、ID7キャンバス、通知購読、初期化失敗時の解除、必須信号の確認を変更しました。[ライセンス](apps/adas_debug/LICENSE)と[字形の通知](apps/adas_debug/NOTICE)をパッケージに含めます。

[acc]: https://github.com/robertnisipeanu/idrive-apps/issues/142
[sign]: https://github.com/jsbaughman/apps/blob/2f0fd43556c35e1785f57a532cc84cbd74fc985a/shared/limit_sign.js
[zeiger-code]: https://github.com/vucko-adv/apps/blob/8348aac4a6977fe6aac8940263624ac705d7f36e/shared/hud.js
[gap-code]: https://github.com/chyiz/idrive7-cluster-plus/blob/9738cefa18ad0e04a308b2c6628743607f562994/apps/cluster_metrics/signals.js
[adv-code]: https://github.com/eroobeeroo/idrive7-cluster-info/blob/9c4553532b1f5a1cf1e19d42ad2a614ff0c7f691/apps/cluster_layouts/dap.js
[motion]: https://github.com/eroobeeroo/idrive7-cluster-info/blob/9c4553532b1f5a1cf1e19d42ad2a614ff0c7f691/apps/cluster_layouts/data.js
