# 運転支援モニター（BMW ID7）

2022年式 BMW X3 G01 LCI（Driving Assistant Professional）を想定したセンター画面用の読み取り専用アプリです。ID は `adas_debug` です。v0.5.2 で実車表示を確認した描画経路を使い、v0.8.0 では [app.json](apps/adas_debug/app.json) から直接ダッシュボードをビルドします。

## 起動とタイトル

1. 静的タイトルは `ADAS BOOT v0.8.1` です。開始案内の送信後に `ADAS v0.8.1 READY` と表示します。画面を開き直したときに再描画し、表示中は内容が変わらなくても約5秒ごとに再送します。
2. 「開始」で `RUNNING 12/22` のように購読設定の成功数と対象数を表示します。通知の受信数は画面下段で確認します。設定中も一時的に 0 件と表示されます。全件失敗時は画面の案内に従って「停止」し、`STOPPED` を確認してから再度「開始」を押します。
3. 日本語描画に失敗すると、以降は英語の簡易表示に切り替わります。開始案内、速度・ブレーキ・車間などの主要値、失敗時の案内を表示します。ボタンは車載側の日本語表示のままです。切り替え時は `data/adas_debug.log` に `ADAS switching to English display` を記録します。
4. `DISPLAY ERROR` の後ろは PNG（画像生成）、FILE（保存）、HANDLE（リソース登録・取得）、GRAPHIC（画像設定）、RELEASE（古い画像の解放）です。応答が4秒を超えてもエラーを出します。START ERROR は初期化失敗、SAFE MODE は連続失敗による保護動作です。タイトル自体も出ない場合は Store の導入結果と `data/adas_debug.log` の starting、entry point、mapped entry、ADAS declared feeds、initialized、entry resources、open entry state、ADAS first frame sent、警告・エラーを確認します。RHMI の作成や画面オープン以前の失敗はタイトルだけでは追えません。

[公開32本の比較表、kit の差分と変更根拠](docs/canvas-comparison.md)

## ダッシュボード版 v0.8.0

![模擬信号。自車41 km/h、車間28.5 m、右逸脱、ブレーキ2段の例](docs/dashboard.png)

**画像は模擬通知です。実車での受信・精度は未確認です。** 図は推定を含み、更新の遅れや誤認があります。運転判断には周囲の状況、道路標識、車両の純正表示を使ってください。空欄は安全や車両不在を保証しません。

[アプリアイコン](apps/adas_debug/icon.png) は256×256 pxのまま、図柄を176×176 pxの範囲に収めました。app.json に iconGlyph はなく、同梱ビルダーは PNG を直接コピーします。ダッシュボードは1600×520を維持し、制限標識の半径を67から50 px、自車幅を104から78 px、先行車幅を76から57 px、隣車幅を72から54 pxに縮小しました。

## ダッシュボードの操作と消去

起動直後に「開始」を押す案内と、開始・停止・設定ボタンが表示されます。「開始」で通知購読とローカル記録を開始し、前回の記録を上書きします。「停止」、画面移動、フォーカス喪失で解除し、手動で再開します。車両信号の取得要求、車両設定変更、車両制御、診断要求は行いません。

下段は信号別の状態と通知回数です。「対象外」はビルド後の宣言なし、「失敗」は購読設定の失敗、「待機」は初回通知待ち、「通知のみ」は読める項目なしです。「解除未確認・再開不可」が出た場合は試験を中止してください。

受信時刻を単調時計で管理し、次の期限に達した値と連動する図を次の描画時（約333 ms間隔）に消します。読み取れない通知も前の値を置き換えます。変化時しか配信されない信号は、値が一定でも消えることがあります。

- 500 msでブレーキ段、1秒でスイッチ、gapX、車種、境界、隣車線、物体、LCA、カメラ灯色が失効します。ブレーキはサービス喪失通知も監視します。
- 1.5秒でgap、車速、横方向、カメラ標識、信号機表示、10秒でオドメーターを除くその他の信号が失効します。別の有効な出典がある項目は切り替えます。

## 信号と推定の根拠

[宣言](apps/adas_debug/app.json)と[購読一覧](apps/adas_debug/feeds.js)に完全な名前があります。下記は公開実装で読んでいる項目と当アプリの表示規則です。公開例にも未走行の実装や記録再生用の処理があります。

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

**ブランチからビルドできる構成です。実車のStoreでのインストールと起動は未確認です。** [Storeのブランチ配布仕様](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md#3-repo-tree)に合わせ、ブレーキインジケータと同じ方式で `mgu-repo.json`、アイコン、ビルダーとランタイムを同梱しました。センター画面には外部のDPFツールキットもcluster-renderも不要です。

1. この変更一式がGitHub上の対象ブランチに反映されていることを確認します。ローカルの未コミット変更はStoreから取得できません。
2. Storeの **Sources → Add source** で `yu-orz/mgu-adas-debug` を追加し、**Branch** で対象ブランチを選択します。
3. 一覧を更新し、ID7の「運転支援モニター」0.8.1を選びます。車載側にPythonビルド環境と互換性のある純正アプリ由来のSDKが必要です。BMWのSDKや実車カタログはリポジトリに含めません。

ダッシュボード版の全信号はインスタンス1です。ACCを含む22信号（19インターフェース）はすべて任意です。宣言は [app.json](apps/adas_debug/app.json) にあります。ビルド時に車載カタログを参照できる場合は信号を絞り込みます。カタログがない場合は22信号がマニフェストに残ります。宣言と実車での許可・配信は個別に確認してください。

`READY 0/0` と「対象の信号がありません」ならビルド後の対象は0件で、開始を押しても前回ログは消えません。「すべての信号の購読に失敗」なら、宣言はありますが購読できていません。ログの `ADAS declared feeds` に対象数が出ます。

## ダッシュボードの実車確認

### 1. 停車中（Pレンジ）

1. 停車中にインストールし、タイトルとボタン、各欄の日本語、欠けやちらつき、純正表示への干渉を確認します。起動だけでは購読が始まらないことを確認します。
2. 「開始」を押し、各欄の生値と下部の状態を記録します。未受信と先行車「なし」を区別します。通知が自然に途絶した欄で各期限後に値と図が消えることを確認します。
3. 停車中にブレーキのオン／オフと段の生値、解除時のバー消去を確認します。「停止」と別画面への移動をそれぞれ試し、再表示時に値が残らず、カウントと記録が止まることを確認します。手動再開で二重購読がないか確認します。表示干渉、停止不能、解除エラーがあれば走行確認には進みません。

### 2. 走行中（同乗者が確認）

1. 出発前に停車したまま「開始」を押します。運転者は画面の操作や記録をせず、同乗者が通常走行で自然に得られる変化を確認します。アプリに車速・シフトによる起動制限はありません。
2. 同乗者は先行車の出入りと図の動き、純正ACC表示・設定段数、道路標識と標識値、車速と設定速の単位、gapX÷16とgapの整合、車線の左右と線種、隣車両の割当、支援と警告の生値、標識・信号機の誤認、操舵角とヨーの符号を照合します。試験のために車間を詰めたり、警告を誘発したりしません。
3. 安全な場所に停車して「停止」し、ログと観察結果を照合します。次の「開始」で前回ログが置き換わります。

## ブレーキ無反応の切り分け

2027-01-01 の報告を受け、[BimmerVision の BLS と相対段][brake]、[Cluster+ の DSC 購読][dsc]、[cauliflowermossgrape の Live Data][live] と [Brake Test][brake-test] を確認しました。Live Data は同じ段信号を Driver braking としており、Brake Test は減速度と速度から停止を測ります。[Cluster+ の G30 での観測][dsc-note]には、通常制動中でも段信号が反応しない例があります。そこで使う油圧の診断要求は本アプリの購読範囲外です。ACC・自動制動を直接示す別の通知は確認できず、減速や周辺物体の灯火から自車ブレーキを推定する処理は追加していません。

- 停車中に「開始」し、ペダルを踏む／戻す操作と「スイッチ」「制動段」の回数・表示を照合し、すぐに「停止」します。ログの `brake.raw.dummy2` と `stage.raw.statusBrakingDriver` を時刻順に比較します。列挙型の name／value 包装にも対応しました。スキーマ不一致時は表示判定を保留し、生値の取得を続けます。
- 通常走行で自然に ACC が減速した場合だけ同乗者が時刻を控え、手動制動時と別に記録します。比較用に同じ構造内の `statusUnitRunDSC`、`qualifierFunctionABS`（[Cluster+][dsc]）、`qualifierFunctionASC`、`qualifierFunctionFDR`（[Live Data][live]）も数値が届けば残します。これらは自動制動の判定には使いません。緊急制動を誘発しないでください。
- `health`、`received`、`schemaMismatch`、`lostAtMs`、`raw` の順に、購読失敗・未通知・型違い・サービス喪失・値の不変を切り分けます。短い履歴のため、比較したい操作ごとに保存・送信してください。

## HUD／メーターの表示（v0.8.0、初期値オフ）

v0.8.0 で総走行距離（オド）、アプリ起動時刻、経過時間を追加しました。HUD 装備の G01 では停車中に「設定」で **表示先を HUD、表示項目を「オド＋開始・経過」または「両方」** にし、戻って「開始」を押します。設定に入ると購読が止まります。

| HUD の模擬画像 | メーターの模擬画像 |
|---|---|
| ![HUD](docs/hud.png) | ![map](docs/cluster.png) |

上段は総走行距離 23817 km と先行車距離 28.5 m、下段は開始時刻 09:15 と経過 27 分（+00:27）の例です。経過は時間と分で、24時間を超えても継続します。

- 「表示項目」は「距離」→「オド＋開始・経過」→「両方」の順で循環します。`data/settings.json` の `clusterItems` は順に `gap`／`trip`／`both`。旧版からの更新時や不正値の場合は従来の距離のみです。
- 「表示先」は「オフ」→「メーター（map）」→「HUD」の順で循環します。

- **オフ** はセンター画面だけに表示します。
- **メーター（map）** は中央の地図領域を使います。純正地図が使用中は待機し、Assisted Driving View（ADV、`0x111`）中は退避します。標準設定では ADV 終了の約1.5秒後に復帰します。ACC オンと ADV 表示は同義ではありません。
- **HUD** はメーターの地図領域を使いたくない場合の選択肢です。HUD 装備車でのみ使えます。純正ポップアップやリスト（標準 HUD では `0x321`／`0x322`）の表示中は退避します。

追加表示には ID7 用 cluster-render が必要です。未導入、接続失敗、選択先が非対応、HUD の解像度が不明またはバッジが収まらない場合はセンター画面だけを使います。HUD が使えなくてもメーターへは切り替えません。`data/settings.json` の `clusterGap` は `off`（初期値）／`map`／`hud` です。旧設定の真偽値は `true` を `map`、`false` を `off` として読み込むため、再設定は不要です。未設定・不正値はオフになります。

### 信号の根拠と開始時刻

[Cluster+ の宣言][kombi-spec]を参照し、`de.bmw.infotainment.KombiIF` のインスタンス 1 で次の2属性を任意購読します。どの表示設定でも「開始」から通知のみを受け、初期値の取得要求は送りません。

- **ODO** は `statusRangeTankStatus.mileageKilometre`。[Cluster+][odo]、[Service][service]、[Live Data][live] に従い、0 以上 16777215 未満の整数を km として表示します。未受信、対象外、無効値は `-- km`。変化時のみの配信に備え、次の通知または購読停止まで保持します。配信が途絶えると古い値が残る可能性があります。トリップ距離や航続可能距離への置換は行いません。
- **TIME** は [Cluster+ の購読][clock]と[時刻判定][clock-check]に基づく `statusShowTimeDate`。車両の表示時刻 `displayHour`、`displayMinute`、`displaySecond`（省略時は0秒）を使います。範囲外、`statusDisplayClockTimeDate` が15などの無効値、日付が付いていて未初期化・不正な場合は使いません。
- 開始はアプリ起動時です。実際の発進やイグニッションは検出しません。起動時の `Date` のローカル時刻を使い、初回の有効な車両時計通知で、受信時の車両時刻から起動後の経過を引いた時刻に一度だけ補正します。通知が来なければ `Date` のままです。経過は `process.hrtime` の単調時計で計測します。停止・再開や設定変更ではリセットせず、アプリ再起動でリセットします。下段の TIME が「途絶」になっても補正済みの開始時刻は保持します。

### 純正表示との関係

[cluster-render の調停仕様（Arbitration）][renderer]によると、ID7 の表示先は中央の `map`（`0x100`、1088×480）、全面の `panel`（`0x203`、1920×720）、`hud`（`0x323`／`0x373`）の3つです。`panel` は表示中に純正メディア欄（`0x200`）が退避するため使いません。

1スロットに表示できるコンテンツは1つです。バッジの周囲を透明にしても、そのスロットの純正表示は置き換わります。**純正右欄を残したまま距離を重ねられるスロットは確認できていません。** 別のブレーキ表示アプリでも、表示時に右の情報欄が消えたという実車報告があります。レイアウト変更アプリの bimmer-lab「cluster_themes」や NamelsMissing「custom_cluster」は純正情報を自前で描き直しています。本アプリには右欄の再描画機能がなく、完全な共存はできません。

[プロトコル][protocol]に従い、両方とも `class=overlay, exclusive=0, contend=0, guide_hold=0, yield=1` を指定します。距離のみのメーターは[Cluster+ の配置][placement]を参考に中央経路と速度欄を避け、従来の左上座標 (256,374)、84×26 px、文字19 px を維持しています。HUD は上部と中央をなるべく空けるため、接続時の `hello` で受け取った解像度に合わせて下部中央に配置します。800×480、480×240 とも下端から12 px 空け、距離のみは120×36 px、文字26 px で描画します。オドを含む2行表示は同じ配置基準で map は204×52 px、HUD は280×70 px です。

約250 msごとにセンター画面と同じ推定距離（m、小数1桁まで）を確認し、接続後の初回と表示値が変わったときに画像を送ります。距離の消失・失効時は「距離」ならレイヤーを解放し、「両方」なら距離だけ消します。停止、画面移動、オフ、表示先の変更時には接続を閉じてレイヤーを解放します。

### 実車での確認手順

**本バージョンのメーター／HUD 表示は実車未確認です。** 車両や renderer の版・設定によって表示や復帰のタイミングが異なる場合があります。

1. 停車中にアプリを起動した時刻と純正オドを控えます。1分以上待って HUD と「両方」を選び「開始」し、先行車なしでもオド・開始時刻・経過が見えるか照合します。走行中の確認は同乗者が行います。
2. 先行車検出時に距離がセンター画面と一致するか、右欄・地図・案内・速度・警告などに干渉しないかを確認します。HUD では純正ポップアップやリスト、メーターでは ADV の表示中に退避し、終了後に復帰するかを確認します。
3. 対象消失、値の失効、「停止」、画面移動で距離が消えるかを確認します。干渉があれば安全な場所に停車して「停止」を押し、設定をオフにしてください。
4. 停車後、再開で上書きする前に `data/adas-capture.json` の `sources` で `odo` と `clock` の `health`、`received`、`usable`、`raw` を確認します。純正オドの増分と `mileageKilometre`、車両時計と時分秒を比較します。G01 での初回配信、更新間隔、時計の遅延、MGU のタイムゾーンとスリープ中の経過計測は未確認です。
5. 停止・再開後も開始時刻が変わらず、オドは再受信を待つこと、アプリ再起動時には開始が更新されることを確認します。

## デバッグログの保存と送信

1. 「開始」で `data/adas-capture.json` を新規作成し、約2秒ごとと停止時に一時ファイルから置換します。保存エラーで購読を止めます。前回の記録は次の開始で上書きされます。
2. 停車して「停止」→「設定」→「サーバーとペアリング」の順に押します。
3. スマホで https://mgu-debug.p-yamasoft.jp/pair を開き、車載画面の6桁のコードを入力して承認します。コードの有効期限は5分です。期限切れや失敗のときは「サーバーとペアリング」を押し直し、新しいコードで再試行してください。
4. 車載画面に「ペアリング完了」と「設定済み（mgu-debug.p-yamasoft.jp）」が表示されたことを確認し、「デバッグログを送信」を1回押します。自動送信はありません。

送信先は `data/settings.json` の `uploadUrl`（初期値は空文字）に保存され、アプリを更新しても保持されます。次回からは「停止」→「設定」で送信先を確認して送信できます。送信先表示はホスト名のみで、パスやトークンは表示しません。送信先が未設定の場合は、ログの保存場所とペアリングの案内が表示されます。

**手入力で設定する場合**は「送信先 URL を編集」で「文字切替」と文字ボタンを使って HTTPS のホスト・任意のポート・パスを入力し「保存」します。「クリア」→「保存」で解除できます。URL は128文字以内で、ユーザー情報、クエリ、フラグメントは使えません。手入力した URL は編集画面に全体が表示されます。ペアリング済みの URL は編集画面に読み込まれません。どちらの場合も URL は設定履歴に残るため、設定ファイルや履歴を公開しないでください。

送信時は証明書を検証し、HTTP 2xx で完了します。リダイレクトには追従しません。10秒でタイムアウトします。失敗時は同じボタンで再送できます。送信対象は今回のアプリ起動中に最後に保存できた JSON のみです。再起動後は残ったファイルを手動で回収してください。送信ボタンはディスク上の任意のファイルを読み戻しません。

### 送信ペイロード

HTTPS POST、`Content-Type: application/json`、UTF-8。本文は保存した JSON と同一です。以下は1信号だけに省略した例です。

```json
{
  "schema": 2,
  "sources": [
    {"id":"brake","health":"awaiting","received":true,"seen":1,"usable":0,"receivedAtMs":1798761600000,"lostAtMs":null,"schemaMismatch":true,"raw":{"dummy2":7}}
  ],
  "sourceDefinitions": [
    {"id":"brake","iface":"de.bmw.powertrain.Powertrain","name":"InformationVehicleDrive","instance":"1"}
  ],
  "records": [
    {"feed":"brake","receivedAtMs":1798761600000,"raw":{"dummy2":7},"values":null}
  ]
}
```

- `sourceDefinitions` と `sources` は全22信号を含みます。health は omitted（対象外）、setup（設定中）、awaiting（購読成功）、failed（失敗）。受信有無は received、通知回数は seen、抽出結果が null 以外の回数は usable。receivedAtMs は最終受信、lostAtMs はブレーキ系の最終サービス喪失の Unix ミリ秒で、未発生は null です。サービス喪失は受信に数えません。
- raw は [許可した項目](apps/adas_debug/diagnostics.js) の変換前の数値・真偽値・既知の列挙名です。直接値は scalar、同名項目は最大4値、抽出不能は空オブジェクトです。操舵・ヨーの構造体内の候補名は [Live Data][live] を参照しています。VIN、物体ID、GPS位置、設定、認証情報、任意の文字列や通知全体は含めません。総走行距離、車両時計、走行状態は含むので送信先での保管に注意してください。
- records は受信順で、values は表示用の抽出結果（無効なら null または空オブジェクト）です。信号ごとに通常250 ms以上の間隔、最大16件で、ブレーキ系の生値変化は間隔内でも記録します。全体64 KiBに収まる最新の連続した履歴を残し、履歴から落ちた信号も sources に最終生値を保持します。

## 未確認事項

- デバッグログ送信先のペアリングは実車未確認です。
- 対象車の配信有無、値の型、無効コード、単位と倍率、標識クラス、ACCの意味は未確認です。初回通知、スリープ復帰、送信元の再起動、ネイティブ処理の応答停止も要確認です。自動再購読はありません。
- キャンバス用の日本語字形は同梱しています。実機フォントによってタイトルやボタンの日本語が表示されない可能性があります。ダッシュボードの描画負荷、純正警告との表示優先順位も未確認です。

## オフライン検証

Python 3.12とNode.jsを使い、リポジトリ直下で実行します。SDKや実車は不要です。`test/store.py` はStore用tgzを展開し、模擬SDKで `package.json` のエントリーから同梱ランタイムとアプリを起動します。

```sh
node test/capture.test.js
node test/feedback.test.js
python3 test/store.py
python3 vendor/mgu-kit/tools/build.py --omit-sdk adas_debug
node test/native-wire.js dist/adas_debug
node test/preview.js dist/adas_debug
```

Store向け出力は `dist/adas_debug@0.8.1.tgz` です。SDK非同梱のため、同時生成される `.mgu` 単体での導入は想定していません。最後の2テストはビルド直後の作業ディレクトリに模擬設定と画像を作ります。再実行時はビルドからやり直してください。起動直後の画像は `dist/adas_debug/preview/idle.png`、受信例は `dist/adas_debug/preview/received.png`、メーター用は `dist/adas_debug/preview/cluster.png`、HUD 用は `dist/adas_debug/preview/hud.png` です。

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

[dsc]: https://github.com/chyiz/idrive7-cluster-plus/blob/main/apps/cluster_metrics/signals.js#L3212-L3230
[dsc-note]: https://github.com/chyiz/idrive7-cluster-plus/blob/main/apps/cluster_metrics/signals.js#L4672-L4676
[live]: https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/apps/live_data/signals.js
[brake-test]: https://github.com/cauliflowermossgrape/idrive7-apps/blob/main/apps/brake_test/main.js
[renderer]: https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/README.md#arbitration
[protocol]: https://github.com/robertnisipeanu/idrive-apps/blob/main/native/cluster-render/PROTOCOL.md#L106-L116
[placement]: https://github.com/chyiz/idrive7-cluster-plus/blob/main/apps/cluster_metrics/overlay_renderer.js#L171-L229
[kombi-spec]: https://github.com/chyiz/idrive7-cluster-plus/blob/9738cefa18ad0e04a308b2c6628743607f562994/apps/cluster_metrics/app.json#L167-L177
[odo]: https://github.com/chyiz/idrive7-cluster-plus/blob/9738cefa18ad0e04a308b2c6628743607f562994/apps/cluster_metrics/signals.js#L3381-L3399
[clock]: https://github.com/chyiz/idrive7-cluster-plus/blob/9738cefa18ad0e04a308b2c6628743607f562994/apps/cluster_metrics/signals.js#L3504-L3510
[clock-check]: https://github.com/chyiz/idrive7-cluster-plus/blob/9738cefa18ad0e04a308b2c6628743607f562994/apps/cluster_metrics/signals.js#L1056-L1093
[service]: https://github.com/cauliflowermossgrape/idrive7-apps/blob/0a5f8bb27199cd17b13198de098e7e539512096f/apps/service/extras.js#L59-L65
