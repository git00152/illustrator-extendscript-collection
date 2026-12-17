# ink-bleed（インクの滲み・かすれ）

選択したオブジェクトに、インクの滲みと筆のかすれをベクターパスで加えます。

![プリセットの見本](preset-samples.png)

- `ink-bleed-panel/`：CEPパネル版（推奨）。計算をパネル側で行うので速く動きます。
- `ink-bleed.jsx`：パネルを入れずに使う単体スクリプト版です。パネル版より大幅に遅くなります。
- 生成処理は、両方とも `ink-bleed-panel/js/ink-engine.js` を使います。単体スクリプト版を使うときも、このフォルダ全体をまとめて置いてください。

## パネルの導入

このパネルは、Illustrator の「拡張機能（CEP パネル）」です。Adobe のマーケットプレイスでは配布していないので、ファイルを手動で置いて使います。作業は次の 4 段階で、10 分ほどかかります。

1. パネルのファイルを手に入れる
2. Illustrator が自作の拡張機能を読み込めるようにする（最初の 1 回だけ）
3. パネルのフォルダを決まった場所に置く
4. Illustrator で開く

手順は Adobe が開発者向けに公開している資料（[CEP 12 HTML Extension Cookbook](https://github.com/Adobe-CEP/CEP-Resources/blob/master/CEP_12.x/Documentation/CEP%2012%20HTML%20Extension%20Cookbook.md) の「[Debugging Unsigned Extensions](https://github.com/Adobe-CEP/CEP-Resources/blob/master/CEP_12.x/Documentation/CEP%2012%20HTML%20Extension%20Cookbook.md#debugging-unsigned-extensions)」と「[Extension Folders](https://github.com/Adobe-CEP/CEP-Resources/blob/master/CEP_12.x/Documentation/CEP%2012%20HTML%20Extension%20Cookbook.md#extension-folders)」）に沿っています。

対応バージョンは Illustrator 2021（25.0）以降です。動作を確認したのは macOS 版 Illustrator 31.0 だけで、Windows では確認していません。

### 1. パネルのファイルを手に入れる

1. [このリポジトリのトップページ](https://github.com/git00152/illustrator-extendscript-collection)を開き、緑色の **Code** ボタンを押して **Download ZIP** を選びます。
2. ダウンロードした ZIP をダブルクリックして展開します。
3. 展開したフォルダの中の `scripts` → `ink-bleed` と開くと、`ink-bleed-panel` というフォルダがあります。これがパネル本体です。

パネルは HTML・CSS・JavaScript のファイルだけでできています。アプリやインストーラーは含まず、インターネットとの通信や、ほかのプログラムを起動する処理もありません。気になる場合は、テキストエディタで中身を確認できます。

### 2. 自作の拡張機能を読み込めるようにする（最初の 1 回だけ）

Illustrator は通常、Adobe の署名が付いた拡張機能しか読み込みません。このパネルには署名がないため、Adobe が開発者向けに用意している `PlayerDebugMode` という設定を有効にします。

> [!IMPORTANT]
> この設定を有効にすると、このパネルに限らず、署名のない拡張機能がすべて読み込まれるようになります。拡張機能のフォルダには、出どころが分かるものだけを置いてください。元に戻す方法は「[取り除くとき](#取り除くとき)」にあります。

#### macOS の場合

ターミナルという、文字で命令を入力するアプリを使います。

1. Illustrator を終了します。
2. Finder で **アプリケーション** → **ユーティリティ** → **ターミナル** を開きます（Spotlight で「ターミナル」と検索しても開けます）。
3. 次の 2 行をまとめてコピーし、ターミナルの画面に貼り付けて、return キーを押します。

   ```bash
   defaults write com.adobe.CSXS.11 PlayerDebugMode 1
   defaults write com.adobe.CSXS.12 PlayerDebugMode 1
   ```

   何も表示されずに次の行に戻れば成功です。Illustrator は版によって `CSXS.11` と `CSXS.12` のどちらかの設定を見るので、両方に設定しています。

4. ターミナルを閉じます。

#### Windows の場合

レジストリエディタを使います。値を間違えないよう、書かれたとおりに入力してください。

1. Illustrator を終了します。
2. スタートメニューで「regedit」と入力し、**レジストリ エディター** を開きます。
3. 上部のアドレス欄に `HKEY_CURRENT_USER\Software\Adobe\CSXS.12` と入力して Enter を押します。
4. 右側の空いている所を右クリックし、**新規** → **文字列値** を選びます。名前を `PlayerDebugMode` にします。
5. 作った `PlayerDebugMode` をダブルクリックし、値のデータに `1` と入力して OK を押します。
6. 3〜5 を `HKEY_CURRENT_USER\Software\Adobe\CSXS.11` でも行います。

`CSXS.11` や `CSXS.12` が見つからない場合は、左側のツリーで `Adobe` を右クリックし、**新規** → **キー** を選んで、その名前のキーを作ってから 4〜5 を行います。

### 3. パネルのフォルダを決まった場所に置く

`ink-bleed-panel` フォルダを、Illustrator が拡張機能を探す場所にコピーします。

#### macOS の場合

1. Finder で、メニューバーの **移動** → **フォルダへ移動...** を選びます（command + shift + G でも開けます）。
2. 次をそのまま貼り付けて return キーを押します。

   ```text
   ~/Library/Application Support/Adobe/CEP/extensions
   ```

   「フォルダが見つかりません」と出る場合は、`~/Library/Application Support/Adobe/CEP` まで開き、その中に `extensions` という名前のフォルダを新規作成してから開きます。

3. 開いたフォルダに、手順 1 の `ink-bleed-panel` フォルダをコピーします。

#### Windows の場合

1. エクスプローラーのアドレス欄に `%APPDATA%\Adobe\CEP\extensions` と入力して Enter を押します。見つからない場合は、`%APPDATA%\Adobe\CEP` を開いて `extensions` フォルダを作ります。
2. 開いたフォルダに、手順 1 の `ink-bleed-panel` フォルダをコピーします。

### 4. Illustrator で開く

Illustrator を起動し、メニューの **ウィンドウ** → **エクステンション** → **インクの滲み・かすれ** を選びます。

メニューに出てこないときは、次を確認してください。

- 手順 2 の後に、Illustrator を一度終了してから起動し直したか。
- `extensions` フォルダの中に `ink-bleed-panel` フォルダがあり、その中に `CSXS` フォルダと `index.html` がすぐ見えるか。フォルダが二重（`ink-bleed-panel` の中にさらに `ink-bleed-panel`）になっていると読み込まれません。

### 取り除くとき

1. 手順 3 の `extensions` フォルダから `ink-bleed-panel` フォルダを削除します。
2. ほかに署名のない拡張機能を使っていなければ、`PlayerDebugMode` の設定も元に戻します。
   - macOS：ターミナルに次の 2 行を貼り付けて return キーを押します。

     ```bash
     defaults delete com.adobe.CSXS.11 PlayerDebugMode
     defaults delete com.adobe.CSXS.12 PlayerDebugMode
     ```

     「does not exist」と表示された場合は、その設定がもともとないという意味なので、問題ありません。

   - Windows：レジストリエディタで、手順 2 で作った `PlayerDebugMode` を右クリックして削除します。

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
