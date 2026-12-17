# ink-bleed（インクの滲み・かすれ）

選択したオブジェクトに、インクの滲みと筆のかすれをベクターパスで加えます。

![プリセットの見本](preset-samples.png)

- `ink-bleed-panel/`：CEPパネル版（推奨）。計算をパネル側で行うので速く動きます。
- `ink-bleed.jsx`：パネルを入れずに使う単体スクリプト版です。パネル版より大幅に遅くなります。
- 生成処理は、両方とも `ink-bleed-panel/js/ink-engine.js` を使います。単体スクリプト版を使うときも、このフォルダ全体をまとめて置いてください。

## パネルの導入

このパネルは署名済みの ZXP として配布していません。手動で導入します。

1. Illustrator が署名なしの拡張を読み込めるようにします。この設定をすると、署名のない拡張機能がすべて読み込まれるようになります。信頼できる拡張だけを置いてください。

   ```bash
   defaults write com.adobe.CSXS.11 PlayerDebugMode 1
   defaults write com.adobe.CSXS.12 PlayerDebugMode 1
   ```

2. `ink-bleed-panel` フォルダを、CEP の拡張フォルダにコピーします。

   ```bash
   mkdir -p "$HOME/Library/Application Support/Adobe/CEP/extensions"
   cp -R ink-bleed-panel "$HOME/Library/Application Support/Adobe/CEP/extensions/ink-bleed"
   ```

   Windows では `%APPDATA%\Adobe\CEP\extensions\ink-bleed` にコピーし、レジストリの `HKEY_CURRENT_USER\Software\Adobe\CSXS.11` と `CSXS.12` に文字列値 `PlayerDebugMode` = `1` を追加します。Windows での動作は確認していません。

3. Illustrator を再起動し、**ウィンドウ > エクステンション > インクの滲み・かすれ** で開きます。

対応バージョンは Illustrator 2021（25.0）以降です。動作を確認したのは macOS 版 Illustrator 31.0 だけです。

## 使い方

1. オブジェクト（パス・複合パス・グループ・テキスト）を選択して「プレビュー」を押します。
2. プレビュー中は、設定を変えると自動で作り直します（「設定を変えたら自動でプレビュー」がオンの場合）。
3. 「適用」で確定し、「取り消し」で元に戻します。プレビューせずに「適用」を押すと、そのまま作成して確定します。

結果は元のオブジェクトの上に「Ink Bleed」グループとして作られます。中身は Core（本体）と、Halo outer・Halo inner（乗算の淡い滲み）です。元のオブジェクトは、設定に応じて非表示・そのまま・削除のいずれかになります。

単体スクリプト版は、**ファイル > スクリプト > その他のスクリプト...** から `ink-bleed.jsx` を選んで実行します。

## 部分適用（パネル版のみ）

ダイレクト選択ツールでアンカーポイントを一部だけ選んで実行すると、選んだ点と、選んだ点どうしを結ぶ線分の周辺だけに効果がかかります。効果は「範囲のぼかし」の距離をかけて弱まり、それより離れた部分は元の輪郭のまま残ります。パスは作り直されるため、元のアンカーポイントの位置や数は保たれません。

## ランダム性

「滲み」欄の「ランダム性」で、輪郭の揺らぎを場所ごとにどれだけ変えるかを調節します。0 では、どこも同じ調子の凹凸になります。上げるほど、穏やかな区間と荒れた区間の差、揺らぎの粗さと細かさの混在、繊維の向きの偏り、まれなインク溜まりと輪郭の外の小さな飛沫が増えます。単体スクリプト版には調節欄がなく、50 相当で固定です。

## 保存する設定

- パネル版は、設定をパネル内の localStorage に保存します。
- 単体スクリプト版は、設定を Illustrator のユーザーデータフォルダ（`Folder.userData`）の `InkBleedKasure_settings.txt` に保存します。

どちらも、ネットワーク通信、外部コマンドの実行、Node.js は使いません。
