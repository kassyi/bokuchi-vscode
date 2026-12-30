# Bokuchi for VS Code 設計

[English](DESIGN.md)

Bokuchi のプレビューを VS Code / Antigravity のタブ内で動かす拡張機能です。

決めたことは 3 つです。

1. **アップストリームのファイルは変更しない。** 新しいファイルの追加だけを許可し、CI と更新コマンドで確認します（例外は `.gitignore`）。
2. **使うのはプレビュー部分だけ。** 編集・保存・Undo は VS Code に任せます。
3. **VS Code 標準の Markdown プレビューと同じ使い方にする。** テキストエディターの右上のボタンで開き、以後はテキストエディターに追従します。

## 1. 全体像

```mermaid
flowchart LR
  LINK["path:line のリンク"] -->|VS Code が開く| TEXT
  subgraph IDE["VS Code / Antigravity"]
    TEXT["テキストエディター<br/>編集・保存・Undo"]
    PANEL["vscode/extension<br/>previewPanel"]
    subgraph TAB["Bokuchi タブ（Webview）"]
      MAIN["vscode/webview<br/>shim・行番号・ハイライト"]
      PREVIEW["src/ の Preview.tsx<br/>無変更で利用"]
    end
  end
  TEXT -->|本文・表示中のファイル・行| PANEL
  PANEL -->|postMessage| MAIN
  MAIN -->|マウント| PREVIEW
```

`App.tsx`、Monaco Editor、タブバーは使いません。

## 2. アップストリームとの接続

`src/` は書き換えず、ビルド時に 2 か所だけ差し替えます。

```mermaid
flowchart LR
  UP["src/<br/>無変更"] --> VITE{"Vite ビルド"}
  SHIM["shims/<br/>@tauri-apps/* の代替"] -->|差し替え 1| VITE
  WRAP["webview/parseMarkdown.ts<br/>行番号を付けるラッパー"] -->|差し替え 2| VITE
  VITE -->|成功| OUT["dist/vscode/"]
  VITE -->|差し替え先が消えた| ERR["ビルドエラーで検出"]
```

| Tauri の呼び出し | VS Code での代替 |
| :--- | :--- |
| 変数展開 `process_markdown` | TypeScript で同じ処理を実装 |
| 画像の読み込み `readFile` | `workspace.fs`（ワークスペースとドキュメントのフォルダー内だけ許可）。`a.svg?v=1`、`/img/a.png`、`C:/docs/a.png` など、アップストリームが解決できないパスは先にラッパーで書き換える |
| 外部リンク `openUrl` | `env.openExternal` |
| クリップボード | `env.clipboard` |

ここにない呼び出しは例外を発生させます。

## 3. `path:line` での移動

行への移動は VS Code に任せ、Bokuchi はその結果に追従します。

```mermaid
sequenceDiagram
  actor User as ユーザー
  participant Text as テキストエディター
  participant P as previewPanel
  participant B as Bokuchi タブ
  User->>Text: a.md を開く
  User->>P: 右上のボタンを押す
  P->>B: 左に開き、本文とカーソル行を渡す
  User->>Text: b.md:80 をクリック
  Text->>P: b.md がアクティブになった
  P->>B: b.md の本文
  Text->>P: 選択イベント（80 行目）
  P->>B: 80 行目へ移動
  B->>B: 描画を待ち、スクロールしてハイライト
```

どの操作に追従するかは選択イベントの `kind` で決めます。

| `kind` | 主な操作 | 動作 |
| :--- | :--- | :--- |
| `Command` | リンク、Quick Open、検索結果 | 移動してハイライト |
| `undefined` | 以前のカーソル位置の復元 | 移動だけ |
| `Keyboard` / `Mouse` | 通常の編集とクリック | 何もしない |

### 配置と追従の制御

Bokuchi のタブは 1 枚だけ開き、ウィンドウを再読み込みすると復元されます。ボタンを押すと必ずテキストエディターと同じウィンドウの左側に新しいグループを作って開き、別の場所やフローティングウィンドウで開いている場合はそこへ移動します。ただし、どのグループがどのウィンドウにあるかは API では分からないため、ウィンドウが複数あるときはボタンを押すたびにタブを作り直す仕組みです。

グループはロックし、プレビューにフォーカスがあるときに開いたリンクやファイルが上に重ならないようにしています（別の拡張機能が 1 列目を明示して開いた場合は重なります）。なお、`newGroupLeft` と `lockEditorGroup` はどのウィンドウにもフォーカスがないとメインウィンドウに作用します。そのため、ボタン操作時はそのエディターのグループを `splitEditorLeft` に渡し、ロックするグループはプレビューの背後に一瞬だけ開く空のドキュメントで指定します。どちらの引数もドキュメントにないため、エディターテストで確認しています。

追従の対象は `file:` と `untitled:` の Markdown に限定し、差分の比較元などは無視します。移動後 3 秒間は図や画像の描画で高さが変わっても位置を補正し、スクロールなどの操作をすると補正を停止します。テキストエディターのカーソルがすでにその行にあると、同じリンクをもう一度クリックしても選択イベントが発火しないため、Bokuchi は動きません。

### スクロール同期

テキストエディターとプレビューの先頭行を、双方向で揃えます。

- プレビュー内の入力（ホイール、押下、キー）があると、テキストエディターがスクロールするまでプレビューが主導します。そのため、同期やレイアウトの変化によるスクロールはテキストエディターに送られず、Webview 側にタイマーは不要です。
- テキストエディターのスクロールは、誰が動かしたかを API で判別できません。プレビューまたはリンクが動かしてから 200 ミリ秒間は、スクロールイベントを無視します（`scrollGate.ts`）。ただし、テキストエディターが指定した行に着いていれば、最後の指定から 50 ミリ秒で受け付けを再開します。それ以外の時間はイベントをすぐに送り、プレビューは次のフレームで最新の 1 件だけを反映します。
- `scrollMap.ts` が、ブロックの上端と下端、表の行、コードの行の間を補間します。位置を測り直すのは、レイアウトが変わったときだけです。
- テキストエディターが主導している間は、編集、図、画像でレイアウトが変わっても、先頭行を維持します。
- リンクで移動したときは、従来どおり上に余白を残して表示します。次にスクロールすると、両方の先頭行が再び揃います。
- アクティブになったファイルは、カーソルの位置ではなく、テキストエディターの表示位置で開きます。
- `bokuchi.scrollPreviewWithEditor` と `bokuchi.scrollEditorWithPreview` で、方向ごとにオフにできます。

### 読書ウィンドウ

`Bokuchi: 読書ウィンドウを開く` を実行すると、プレビューを専用のフローティングウィンドウに開きます。通常は `readingWindow.ts` が所定の場所に開いた Markdown タブを検知し、プレビューに表示してからタブを閉じます（以下、この動作を「移す」と呼びます）。設定によってはタブを開かずにリンクを直接受け取ることもできます。

```mermaid
flowchart LR
  subgraph NORMAL["通常モード（タブを移す）"]
    direction TB
    T1["対象グループに<br/>プレビュータブが開く"] --> T2["読書ウィンドウに表示し<br/>ファイルの監視を始める"]
    T2 --> T3["行の選択を待つ<br/>（最大 250 ms）"]
    T3 --> T4["カーソルを 1 行目へ戻し<br/>タブを閉じる"]
    T4 -->|行が未選択なら| T5["3 秒間は行を取得"]
  end
  subgraph CATCH["bokuchi.catchChatLinks オン時"]
    direction TB
    C1["Claude Code 用の API を<br/>chatLinks.ts が差し替え"] -->|成功| C2["タブを開かず代役オブジェクトで<br/>リンクの行を受信"]
    C2 --> C3["読書ウィンドウに直接表示<br/>（チャット列のタブは移さない）"]
  end
  C1 -->|失敗| T1
```

#### 対象となるタブとグループ

| 区分 | 対象（移す） | 対象外（タブを残す） |
| :--- | :--- | :--- |
| 開かれたグループ | Claude Code のチャットがあるグループ、プレビューのグループ、またはどちらかの隣にできそのファイルだけが入った新しいグループ | 隣に前からあった列、チャットがない 1 列目（必ずメインウィンドウにあり、プレビューの追従だけを行う） |
| タブの種類・状態 | プレビュータブ（`workbench.editor.enablePreview` がオフのときはすべてのタブ） | 通常タブ（エクスプローラーのダブルクリックなど）、未保存の変更があるファイル、固定したタブ |

チャットのリンクはプレビュータブで開きます。エクスプローラーのシングルクリックもプレビュータブになり、リンクと区別できないため移します。エクスプローラーのダブルクリックや「開いたままにする」で通常タブになったものは残します。また、どのグループがどのウィンドウにあるかは API では分からないため、Markdown を単独のフローティングウィンドウへ移動するとチャットの隣と判定され、読書ウィンドウへ移されることがあります。

#### タブのクローズと追従の仕組み

リンクで行が選択されたらすぐにタブを閉じ、行番号のないリンクでは後から何も届かないため、テキストエディターが表示されてから 250 ms 後に閉じます。閉じる前にカーソルを 1 行目へ戻すのは、VS Code が次回開いたときにカーソル位置を復元する仕様上、同じ行へのリンクで選択イベントが発火しなくなるのを防ぐためです。起動後の最初のリンクなどではタブを閉じた後に行が選択されることもあり、イベントは発火しませんが選択範囲は `TextEditor` オブジェクトに設定されます。そのため、閉じられなかったテキストエディターを除き、3 秒間はそのオブジェクトから読み取り、その間にプレビューが別の場所へ移ったら中止します。タブを閉じるとドキュメントの変更イベントが届かなくなるため、以降はファイルの変更を監視して読み直す仕組みです。

ウィンドウを作った後のファイル移動はアクティブなグループに依存しません。複数ウィンドウでのテストではフォーカスが別のウィンドウへ移らないことが多かったものの、プレビューの列番号は常に正しい値でした。一方、歯車アイコンを押すとドキュメントにない引数 `openToSide` を使って設定をプレビューの隣に開きますが、実際にはアクティブなグループの隣に開くため、プレビューへフォーカスが移るのを最大 1 秒待ちます。

#### チャットリンクの直接捕捉（`bokuchi.catchChatLinks`）

`bokuchi.catchChatLinks` をオンにすると、タブは一度も開きません。拡張機能ホストが Claude Code 用に作った `vscode` オブジェクトの `showTextDocument` と `executeCommand` を `chatLinks.ts` が差し替え、Claude Code へテキストエディターの代役を返して、リンクの行をその代役への選択として受け取ります。このモードではチャットの列に開いたタブはリンク以外から開いたものと判断して移さず、差し替えられない場合だけ従来どおりタブを移す動作に切り替わります。Claude Code が更新で別の開き方に変わった場合は検知できないため初期値はオフとしており、Claude Code 2.1.358 で確認済みです（この方法は [VS Code Bridge for Claude Code](https://github.com/Klaster1/vscode-bridge-for-claude-code) を参考にしました）。

## 4. 行番号とプレビューの対応付け

Bokuchi は描画前に変数や数式を置き換えるため途中で行がずれます。元の行番号を計算し、HTML に埋め込みます。

```mermaid
flowchart LR
  RAW["元の Markdown<br/>50 行目: ## 設定"] --> PRE["前処理<br/>変数展開・数式"]
  PRE --> SHIFT["行がずれる<br/>54 行目: ## 設定"]
  RAW --> MAP["lineMap<br/>差分で対応表を作る<br/>54 → 50"]
  SHIFT --> MAP
  SHIFT --> PARSE["src/ の parseMarkdown"]
  MAP --> ATTR["ラッパーが属性を付ける"]
  PARSE --> ATTR
  ATTR --> HTML["h2 に元の行番号<br/>50 を付ける"]
```

対応表は両側に 1 回だけ現れる行を基準に作り、変数で一部だけ変わった行は前後の共通部分から対応付けます。数式は差分に頼らず、`mathLines.ts` が同じ置き換えを再現して各数式が占めていた行数を数える方式です。HTML への埋め込み時は marked がブロックを描画する順番を再現して 1 つずつ照合し、一致しなくなったら以降のブロックには番号を付けません。

番号のない行（`:::shake`、生の HTML、GitHub Alerts の先頭行）を指定すると直前のブロックに移動します。コードブロックと表はブロック内の該当行だけをハイライトし、範囲は複数のブロックにまたがってもかまいません。

### プレビュー内の `path:line` リンク（未実装）

`ファイル名:42` を指すリンクをクリックすると、VS Code で 42 行目を開きます。アップストリームは相対リンクを無視するため、親要素で先にクリックを受け取る設計です。`foo.ts:42` のようにフォルダーを含まないリンクはサニタイズで `href` が消えるため、事前に `data-*` 属性へ移します。

## 5. 本文の同期

```mermaid
sequenceDiagram
  participant AI as Claude Code や他のエディター
  participant D as TextDocument
  participant P as previewPanel
  participant B as Bokuchi タブ
  AI->>D: ファイルを変更
  D->>P: 変更イベント
  Note over P: 150 ms まとめる
  P->>B: 本文
  B->>B: 再描画
```

本文の同期は一方向です。プレビュー上のチェックボックスと表の編集は未実装のため操作できないようにしており、実装するときは変更範囲だけを `WorkspaceEdit` で反映し、改行コードを維持します。

CSP の `script-src` は拡張機能のファイルだけを許可しており、`style-src` には `'unsafe-inline'` が必要です。Marp はインラインスクリプトがブロックされるため、現在は無効にしています。

アップストリームの既定の背景は白です。ダークテーマのエディターで白くちらつかないように、設定を受け取ってテーマが決まるまでは、`overrides.css` でエディターの背景色を表示します。

## 6. アップストリームへの追従

```sh
npm --prefix vscode run update
```

```mermaid
flowchart LR
  U["upstream/main"] -->|merge| W["一時的な worktree"]
  W --> C1{"変更範囲の確認<br/>ビルド"}
  C1 -->|成功| C2{"ユニットテスト<br/>契約テスト<br/>エディターテスト"}
  C2 -->|成功| M["main に反映"]
  M --> I["両エディターに<br/>インストール"]
  C1 -->|失敗| NG["main は変更しない<br/>worktree を残して中止"]
  C2 -->|失敗| NG
```

更新コマンドでは push は行いません。`--no-install` でインストールを、`--skip-editor` でエディターテストを省けます。テストと CI の役割は次のとおりです。

| 検証手段 | 確認内容 |
| :--- | :--- |
| 契約テスト | 全種類のブロックを本番と同じ CSP のブラウザーで描画し、図・数式・行番号・全行への移動と CSP 違反 0 件を確認 |
| エディターテスト | 実際の VS Code と Antigravity で §3 の動作を確認 |
| CI | push と PR のほか、週 1 回アップストリームを merge した状態で確認（結果は push しない） |

`src/` の変更が必要になったらアップストリームへ PR を送ります。最初の候補は `parseMarkdown` への行番号出力オプションの追加です。

## 7. `bokuchi-markdown-opener` からの移行

`bokuchi-markdown-opener` は `.md` のテキストタブを捕捉して外部アプリに渡すため、併用できません。アンインストールし、`workbench.editorAssociations` に `"*.md": "bokuchiOpener.markdown"` があれば削除します。`implementation_plan.md` などの Antigravity 専用の割り当ては残します。

## 8. 実装の順序

1 と 2 は実装済みです。

```mermaid
flowchart LR
  S1["1. 表示<br/>描画・同期・画像・CI"] --> S2["2. 行移動<br/>追従・ハイライト<br/>更新コマンド"]
  S2 --> S3["3. 編集とリンク<br/>チェックボックス・表<br/>アウトライン"]
  S3 --> S4["4. 追加機能<br/>Marp・HTML 出力"]
```

## 付録 A. ファイル構成

```text
vscode/
  package.json            拡張機能のマニフェスト
  package.nls*.json       マニフェストの文言（英語、日本語）
  l10n/                   メッセージの文言（日本語）
  vite.config.mts         Webview のビルドと差し替えの定義
  vite.extension.config.mts
  extension/              Extension Host 側
    extension.ts          コマンド、ウィンドウ再読み込み時の復元
    previewPanel.ts       テキストエディターへの追従
    readingWindow.ts      チャットから開いたファイルを専用ウィンドウへ移す
    chatLinks.ts          チャットのリンクを横取りする
    revealTarget.ts       選択範囲から対象の行を求める
    scrollGate.ts         ユーザーのスクロールかどうかの判定
    imagePath.ts          画像パスの検証
  webview/                Webview 側
    main.tsx              Preview.tsx のマウント
    upstream.ts           src/ からの import を集約
    parseMarkdown.ts      行番号を付けるラッパー
    lineMap.ts            行の対応表
    mathLines.ts          数式が占めていた行数
    imageSrc.ts           ローカル画像のパス
    reveal.ts             行への移動とハイライト
    scrollSync.ts         スクロール同期
    scrollMap.ts          行と高さの相互変換
    vsCodeTheme.ts        エディターのテーマの明暗
    variables.ts          変数展開
    shims/                @tauri-apps/* の代替
  shared/                 postMessage の型、CSP
  scripts/                更新、パッケージ、変更範囲の確認
  test/                   unit / webview（契約テスト）/ editor
.github/workflows/vscode-extension.yml
```

## 付録 B. 検証結果

2026-12-30、基準は `ef5c9c1`、VS Code 1.151.1、Antigravity IDE 1.107.0 です。

| 確認内容 | 結果 |
| :--- | :--- |
| ユニットテスト | 142 件成功 |
| 契約テスト | 34 行すべてと、その間の範囲に移動、CSP 違反 0 件 |
| エディターテスト | 両エディターとも 82 件すべて成功 |
| 8,000 ブロックでのスクロール同期 | 34 ミリ秒（2 フレーム）以内に反映 |
| 実際の Claude Code のチャット（2.1.358）でのリンクのクリック、`bokuchi.catchChatLinks` はオン | 両エディターで成功 |
| 8〜10 月のアップストリーム 3 バージョンへの適用（試作版） | ビルド成功。タスクリスト項目だけ行番号が消える |

未検証の項目は次のとおりです。

- 通常のプレビューでの Claude Code のチャットからの実クリック（同じ API の呼び出し順で代用）
- 再読み込み後の読書ウィンドウの復元
- ターミナルのリンク、検索結果からの移動
- Remote SSH / WSL

### 検討して採用しなかった方式

`.md` を最初から Bokuchi で開く方式（custom editor）は、VS Code が行番号を渡さないため採用しませんでした。テキストエディターから自動で切り替える方式も試作しましたが、テキストエディターが一瞬表示されるため見送りました。
