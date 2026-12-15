# `apps/opennext`

RealWorld コマースデモを **Next.js 16.6 canary**(App Router、Cache Components、Partial Prefetching、React Compiler)で実装し、[`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare) と Wrangler で Cloudflare Workers にデプロイするアプリです。

アプリ側のコードは薄く保っています。データ取得・キャッシュ階層・Server Functions は `@realworld/core`、UI コンポーネントは `@realworld/ui` から使います。このパッケージにあるのは次の 3 つです。

- ルート(`app/`)
- レンダリング段階のゲートを置くフィーチャーコンポーネント(`features/`)
- Cloudflare との配線(`lib/`、`wrangler.jsonc`、`open-next.config.ts`)

> **このアプリで使えなかった機能は [OpenNext で使えなかったこと](#opennext-で使えなかったこと) にまとめています。** 使えない公式機能は外して迂回し、使える機能はできるだけ使う方針です。

## ルート

| ルート          | 内容                                                                               | レンダリング                              |
| --------------- | ---------------------------------------------------------------------------------- | ----------------------------------------- |
| `/`             | ヒーロー、注目商品、カテゴリ(件数付き)、サインイン時のおすすめ                     | Partial Prerender、`instant = true`       |
| `/all`          | カタログ: 検索フォーム(GET)、並び替え、カテゴリ絞り込み、ページング、在庫バッジ    | Partial Prerender、`instant = true`       |
| `/product/[id]` | 商品ヘッダーと評価、リアルタイム在庫、カート追加、保存、注目商品への設定、レビュー | Partial Prerender、`instant = true`       |
| `/cart`         | カート明細(楽観的更新の数量ステッパー、削除)                                       | Partial Prerender、`instant = true`       |
| `/saved`        | 保存した商品(楽観的な保存解除)とおすすめ                                           | Partial Prerender、`instant = true`       |
| `/account`      | プロフィールフォーム(`useActionState`)。未サインインならサインインへリダイレクト   | Partial Prerender、`instant = true`       |
| `/sign-in`      | デモ用サインイン(`jane.smith@example.com`、パスワード不要)                         | Partial Prerender                         |
| `/about`        | キャッシュ階層の説明                                                               | 完全に静的(`ensureStatic = 'navigation'`) |

`(store)` レイアウトは `ensureStatic = 'shell'` です。ヘッダーのセッション依存部分(アカウントメニュー、カートバッジ)は `await prefetch()` の後でしか読まないので、ストアの App Shell はすべて静的なままです。ゲートはルート README の方針どおり、`features/*` の中でクエリを呼ぶ直前に置いています。

## 使っている Cache Components の機能と OpenNext での状態

| 機能                                                          | どこで                                                                                           | OpenNext(workerd)での状態                                                                                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `'use cache'` / `cacheLife` / `cacheTag`                      | `@realworld/core` の全クエリ(カテゴリ、商品、カート、保存、アカウント)                           | 動く(KV インクリメンタルキャッシュ)                                                                                                              |
| `'use cache: remote'`                                         | 注目商品、カタログのページ、在庫バッジ                                                           | 動く(KV インクリメンタルキャッシュ。OpenNext が `remote` にも同じハンドラーを登録する)                                                           |
| `'use cache: private'`                                        | セッション(`getSession`)                                                                         | 動く                                                                                                                                             |
| `updateTag`(Server Functions)                                 | カート追加・数量変更・削除、保存、注目商品の設定、プロフィール、サインイン/アウト                | 動く(D1 タグキャッシュ)。ただし静的シェルには載せない([1](#1-静的シェルの実行時再生成))                                                          |
| `prefetch()` / `navigation()`                                 | ヘッダーのセッション部分・カート・保存・アカウント(`prefetch`)、レビュー・おすすめ(`navigation`) | 動く                                                                                                                                             |
| `connection()`                                                | 静的シェルから外したいキャッシュ済みデータ(注目商品、カテゴリ)                                   | 動く(迂回策として使用)                                                                                                                           |
| `<Link prefetch>` / Partial Prefetching                       | 商品カード、カタログ、カテゴリ、カートなど                                                       | プリフェッチ要求は 200 を返す。ただし実行時プリフェッチの応答は `next start` より短い([2](#2-instant-のロック中のナビゲーション))                |
| `ensureStatic`                                                | `(store)` レイアウト `'shell'`、`(marketing)` レイアウト `'navigation'`                          | 動く                                                                                                                                             |
| `instant`(セグメント設定)と `@next/playwright` の `instant()` | 各ページ、e2e                                                                                    | ページは表示できる。`instant()` のロック中のナビゲーションは、クリックのタイミングによって確定しない([2](#2-instant-のロック中のナビゲーション)) |
| Suspense とスケルトン、`AnimatedSuspense`(View Transitions)   | 各ページ                                                                                         | 動く                                                                                                                                             |
| `useOptimistic` / `useActionState`                            | カート追加、数量ステッパー、保存、注目商品、プロフィール、サインイン                             | 動く                                                                                                                                             |
| React Compiler                                                | `reactCompiler: true`                                                                            | 動く(Turbopack ビルド)                                                                                                                           |

## Cloudflare リソース

| バインディング          | リソース                                | 用途                                                        |
| ----------------------- | --------------------------------------- | ----------------------------------------------------------- |
| `DB`                    | D1 `realworld-opennext`                 | アプリのデータ(`@realworld/core`)                           |
| `NEXT_TAG_CACHE_D1`     | 同じ D1(`revalidations` テーブル)       | OpenNext のタグキャッシュ(`d1NextTagCache`)                 |
| `NEXT_INC_CACHE_KV`     | KV `realworld-opennext-cache`           | OpenNext のインクリメンタルキャッシュ(`kvIncrementalCache`) |
| `NEXT_CACHE_DO_QUEUE`   | Durable Object `DOQueueHandler`(SQLite) | 再検証キュー(`doQueue`)                                     |
| `WORKER_SELF_REFERENCE` | この Worker 自身                        | キューから Worker を呼び戻す                                |
| `ASSETS`                | 静的アセット(`.open-next/assets`)       | `_next/static` など                                         |

リソースは `wrangler.jsonc` で ID 指定しています。最初は `cf` CLI で作成しました。Wrangler で作る場合は次のとおりです。

```bash
wrangler d1 create realworld-opennext
wrangler kv namespace create realworld-opennext-cache
D1_DATABASE_ID=<id> pnpm --filter @realworld/db db:migrate:remote
D1_DATABASE_ID=<id> pnpm --filter @realworld/db db:seed:remote
```

タグキャッシュの `revalidations` テーブルは `opennextjs-cloudflare populateCache`(`deploy` が実行)が作ります。

### キャッシュ構成の理由

- **インクリメンタルキャッシュ: Workers KV**
  - 静的シェルと、すべての `'use cache'` / `'use cache: remote'` のエントリを保存します。永続的で、全アイソレート・全コロで共有されます。
  - OpenNext の推奨は R2 ですが、このアカウントでは R2 が無効です(`[10042] Please enable R2 through the Cloudflare Dashboard`)。
  - 鮮度はタグキャッシュで判断するので、KV の結果整合性で問題ありません。
- **タグキャッシュ: D1(`d1NextTagCache`)**
  - `updateTag` / `revalidateTag` はタグごとに 1 行を書き込みます。読み取りのたびにエントリの時刻とタグの再検証時刻を比べるため、無効化は即時かつ全世界に反映されます。
- **キュー: Durable Object(`doQueue`)**
  - 古くなったルートのバックグラウンド再生成を重複排除します。
- `enableCacheInterception` は、Partial Prerendering では無効にする必要があるため `false` です。

## ビルドとデプロイ

```bash
wrangler login   # 初回のみ
pnpm deploy      # build:worker → opennextjs-cloudflare deploy
```

1. `pnpm build:worker`
   - `opennextjs-cloudflare build` が `pnpm build`(`next build`、Turbopack)を実行し、`.open-next/worker.js` と `.open-next/assets` を出力します。
2. `opennextjs-cloudflare deploy`
   - `.open-next/cache` から KV と D1 のタグテーブルを埋めます。
   - その後 `wrangler.jsonc` で `wrangler deploy` を実行します。

`pnpm preview` はローカルでビルドして `opennextjs-cloudflare preview`(`wrangler dev`)で配信します。

デプロイ時の注意:

- `wrangler.jsonc` の Durable Object は `migrations` ではなく宣言的な `exports` で書いています。この Worker は最初に `cf` の `exports` 方式でデプロイしたため、`migrations` に戻すデプロイは API に拒否されます(`reverting to migrations is not supported`、code 100403)。
- `apps/opennext/.cloudflare/`(`cf` のビルド出力)が残っていると、`wrangler deploy` は「`cf` 向けのプロジェクト」と判断して止まります。消してから実行してください。

## Workers Builds（CD）

`main` への push ごとに、Cloudflare の Workers Builds（Git 連携）で本番へ自動デプロイします。PR のチェックは GitHub Actions、D1 のマイグレーションは手動で、ここには含みません。リポジトリの接続は Cloudflare ダッシュボードで行います(下の設定は未適用です)。

ダッシュボードの Worker `realworld-opennext` > **Settings > Build** に次のとおり設定します。

| 設定                                        | 値                                                                                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Git repository                              | `WataruNishimura/vinext-opennext-realworld`                                                                                     |
| Production branch                           | `main`                                                                                                                          |
| Root directory                              | `apps/opennext`                                                                                                                 |
| Build command                               | `pnpm run build:worker`                                                                                                         |
| Deploy command                              | `pnpm exec opennextjs-cloudflare deploy`                                                                                        |
| Build watch paths(Include)                  | `apps/opennext/*`、`packages/*`、`package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`turbo.json`                          |
| Builds for non-production branches(Preview) | 無効                                                                                                                            |
| Build variables                             | 必須なし。`NODE_VERSION`(既定 24.22.1)と `PNPM_VERSION` は未設定のままにする(ルートの `engines` と `packageManager` に従います) |

- **Build command と Deploy command を分ける理由**: `pnpm run deploy` は `build:worker` と `opennextjs-cloudflare deploy` をまとめて実行するスクリプトです。Workers Builds は Build command のあとに Deploy command を実行するので、同じコマンドを 2 回実行しないようにそれぞれに割り当てます。pnpm には組み込みの `pnpm deploy` コマンドがあるため、スクリプトは `pnpm run deploy` で呼びます。
- **Cloudflare の認証情報はデプロイ時だけ必要です。** `build:worker` は資格情報なしで通ります(ビルド時の D1 は `lib/local-context.ts` のメモリ上の Miniflare で、リモートには触れません)。`opennextjs-cloudflare deploy` は Workers Builds が渡す API トークンを使い、`populateCache` で KV と D1(`revalidations` テーブル)に書き込みます。トークンに **Workers KV Storage: Edit** と **D1: Edit** の権限があることを確認してください(自動生成のトークンに足りなければ、権限を足したトークンを選び直します)。
- **クリーンなチェックアウトで動きます。** Workers Builds は毎回新しい環境で依存関係をインストールするので、`apps/opennext/.cloudflare/`(`cf` のビルド出力)が残る心配はありません。ローカルで同じコマンドを試すときは、先に `.cloudflare/` を消してください。
- Node.js は Workers Builds の既定(24.x)がルートの `engines`(`>=24`)を満たします。pnpm はルートの `packageManager`(`pnpm@12.29.0`)で解決されます。

## ローカル開発とテスト

```bash
pnpm dev           # next dev。D1 はメモリ上の Miniflare(lib/local-context.ts)
pnpm e2e:prepare   # e2e ビルド(テスト API 有効)→ ローカル D1 のマイグレーションとシード → populateCache local
pnpm test:e2e      # Playwright。workerd 上の Worker(wrangler dev)に対して実行

# 同じ e2e ビルドを next start(Node)で比較する場合
NEXT_TESTING_API=1 pnpm build && pnpm exec next start -p 3100
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3100 E2E_INSTANT=1 E2E_RUNTIME=node pnpm test:e2e
```

workerd の外(`next build` のプリレンダー、`next dev`、`next start`)には Worker の `env` がありません。そのため `lib/database.ts` は、デプロイ先と同じマイグレーションと決定的なシードを入れたメモリ上の Miniflare D1 を使います。モジュールは実行時に組み立てた指定子で読み込むので、Miniflare が Worker のバンドルに入ることはありません。

e2e は 11 件で、カタログ、商品ページ、カート、保存、注目商品のキャッシュ無効化、アカウント、`/about` へのナビゲーションを扱います。Worker に対しては `instant()` のロックをかけず、最終的な UI を確認します([2](#2-instant-のロック中のナビゲーション))。

- ローカルの Worker(workerd): 11 件すべて成功(Next.js `16.6.0-canary.18`、`@opennextjs/cloudflare` 1.21.0)
- 本番(`PLAYWRIGHT_BASE_URL=https://realworld-opennext.wataru-chame-gon.workers.dev pnpm test:e2e`): 2 回連続で 10 件すべて成功(依存を上げる前のデプロイで、当時の 10 件)。本番では testing API がないので `instant()` のロックは外れ、最終的な UI を確認します。

本番で確認した内容(依存を上げる前のデプロイで確かめたものです。今回は再デプロイしていません):

| 確認                                            | 結果                                                                       |
| ----------------------------------------------- | -------------------------------------------------------------------------- |
| `/about`(完全に静的)                            | `x-nextjs-cache: HIT`、`cache-control: s-maxage=31536000`                  |
| `/`(Partial Prerender)                          | `x-nextjs-prerender: 1`、`x-nextjs-postponed: 1`(静的シェル + resume)      |
| `'use cache: remote'`(新しい検索条件のカタログ) | 1 回目 0.75 秒 → 2 回目 0.46 秒 → 3 回目 0.24 秒                           |
| 保存の切り替え(`updateTag('saved:<id>')`)       | 直後の `/saved` に 0.2 秒以内で反映                                        |
| 注目商品(`updateTag('featured-products')`)      | 直後の `/` に反映(e2e)                                                     |
| D1 タグキャッシュ                               | `revalidations` に `featured-products`、`cart:<id>` などの行が書かれている |

## OpenNext で使えなかったこと

確認した組み合わせは、Next.js `16.6.0-canary.18`、`@opennextjs/cloudflare` 1.21.0(`@opennextjs/aws` 4.3.0)、Wrangler 4.173.1 です(2026-12-15 に確認)。1〜3 はローカルの workerd(`wrangler dev`)で、この組み合わせのまま確かめ直しました。4 は本番でしか起きないので、以前のデプロイ(Next.js `16.5.0-canary.28`、`@opennextjs/cloudflare` 1.20.13)で観測した内容をそのまま載せています。比較には同じビルドを `next start`(Node)で動かしました。

以前の版で必要だった迂回策のうち、要らなくなったものは [迂回が要らなくなったもの](#迂回が要らなくなったもの) にまとめています。

### 1. 静的シェルの実行時再生成

**状態: 使えない。キャッシュ済みデータをシェルに載せないことで迂回。**

**現象**

ビルド時にプリレンダーした App Shell が古くなると、それを作り直すリクエストが完了しません。古くなるきっかけは次の 2 つです。

- シェルに載っているタグへの `updateTag` / `revalidateTag`
- シェル内の `cacheLife` の期限切れ

workerd はそのリクエストを打ち切り(`The Workers runtime canceled this request because it detected that your Worker's code had hung`)、以後そのルートへのリクエストもハングします。

`NEXT_PRIVATE_DEBUG_CACHE=1` で見ると、再生成そのものは成功し、最後の描画で止まっています。止まった時点で未完了の I/O もタイマーもありません。

```
[D1NextModeTagCache]  hasBeenRevalidated tags=…,featured-products,products,categories … -> true
'use cache: remote' registering as cross-request invocation leader [...]
[KVIncrementalCache]  get / set [...]        ← 両方のキャッシュエントリは再生成・保存される
'use cache: remote' Resume Data Cache entry found [...]
'use cache' Resume Data Cache entry found [...]
✘ Uncaught Error: The Workers runtime canceled this request because … your Worker's code had hung …
GET / 500 Internal Server Error (59ms)
```

Next.js も「現在のランタイムの `setTimeout()` 実装では Cache Components の動作を保証できない」と警告しています。

**迂回策**

- 無効化されうるデータや期限のあるデータは、ビルド時のシェルに入れません。対象は注目商品、カテゴリ一覧、カテゴリ件数で、`features/*` で `connection()` の後に読みます。
  - `prefetch()` / `navigation()` では足りません。ドキュメントのとおり、静的プリレンダーはそれらの後ろの内容もシェルに含めるためです。
- `/product/[id]` から `generateStaticParams` を外し、商品ヘッダーをシェルに焼き込まないようにしました。
- データ自体は引き続き `'use cache'` / `'use cache: remote'` でキャッシュされ、`updateTag` で無効化されます(e2e の「featuring a product invalidates…」で確認)。描画が resume 側(動的部分)に移るだけです。

**失ったもの**

- 注目商品とカテゴリが静的シェル(HTML)に含まれなくなりました。初回表示ではスケルトンの後にストリーミングされます。

### 2. `instant()` のロック中のナビゲーション

**状態: 使えない。e2e では Worker に対してだけロックを外し、最終状態を確認することで迂回。**

**現象**

`@next/playwright` の `instant()` の中でリンクをクリックしても、ページの表示が落ち着いた後だとナビゲーションが確定しません(テストは 30 秒でタイムアウト)。行き先には関係なく、完全に静的な `/about` でも `/cart` でも起きます。Turbopack ビルドでも webpack ビルドでも、依存を上げる前の版(Next.js `16.5.0-canary.28`、`@opennextjs/cloudflare` 1.20.13)でも同じです。

- 結果はクリックのタイミングで変わります。ページを開いた直後にクリックすると確定します。表示が落ち着いてから(商品カードが出た 1 秒後、またはロックを取った 1.5 秒後に)クリックすると、`/cart` でも `/about` でも 4 回中 1 回も確定しませんでした。
- 確定しないときは、クリックしてもブラウザーが要求を 1 つも送らず、URL も変わりません。ロックを外すと、そこで初めて動的な要求が出てナビゲーションが進みます。
- Worker が返す実行時プリフェッチ(`Next-Router-Prefetch: 2`)の応答は `next start` より短く、RSC の行が欠けています。`/cart` は 1,692 バイト(`next start` は 2,899 バイト)、`/all` は 9,536 バイト(同 36,393 バイト)でした。`/cart` の応答では途中の行が切れていて、「Your cart is empty.」を含む末尾の行がありません。セグメント単位のプリフェッチ(`Next-Router-Prefetch: 1`)は同じ大きさです。
- 同じビルドを `next start` で動かすと、どのタイミングでクリックしても確定します。OpenNext(workerd)固有の問題です。
- 原因は特定していません。欠けたプリフェッチ応答がロック中のナビゲーションを止めている、というのは推測です。workerd では Next.js が起動時に「Next.js cannot guarantee that Cache Components will run as expected due to the current runtime's implementation of `setTimeout()`」と警告するので、段階的なレンダリングでタスクの順序が崩れている可能性があります。

`/about` へのテストは以前からロックをかけたまま通っていましたが、クリックが間に合ったときだけでした。CI では `/about` と `/cart` のテストが 1 回ずつ 30 秒でタイムアウトし、再試行で通っています。

**迂回策**

- e2e の `instant()`(`e2e/fixtures.ts`)は、OpenNext の Worker に対してはロックをかけずにステップを実行し、最終的な UI だけを確認します。テストには `not-instant-on-opennext` という注記を付けます。
- ロック中にしか成り立たない確認(例: リアルタイム在庫がまだ表示されていないこと)は、`locked` が `true` のときだけ行います。
- `next start` に対して流すとき(`E2E_RUNTIME=node`)は、ロックをかけて instant を検証します。
- アプリ側の `instant = true` と `<Link prefetch>` はそのまま使っています。

### 3. その他の小さな迂回

- **`instrumentation.ts` からの動的 `import()`**
  - 現象: `register()` の中で `await import()` すると、モジュール自体は読み込まれますが、最初の数リクエストがハングします(`The Workers runtime canceled this request because it detected that your Worker's code had hung`)。その後のリクエストはすべて 500 を返します(`This promise was created by a request that has since ended, so it can never settle`)。以前の版では、サーバー起動時に `the module factory is not available` が出ていました。
  - 迂回策: `instrumentation.ts` では静的 import だけを使います。
- **ビルド時の `getCloudflareContext()`**
  - 現象: Wrangler の `getPlatformProxy` 経由になるため、ビルドのたびにマイグレーションとシード済みのローカル D1 が必要です。
  - 迂回策: `lib/local-context.ts` のメモリ上の Miniflare D1 を使います。workerd かどうかは `navigator.userAgent === 'Cloudflare-Workers'` で判定します。
- **R2 が使えない**
  - 迂回策: インクリメンタルキャッシュは KV を使います(アカウント設定の問題)。

### 4. Server Function 直後の再描画(本番で観測)

**状態: 断続的に古い表示になる。後続のリクエストで確認することで迂回。**

**現象**

- 本番で、カートの最後の 1 行を削除した Server Function の応答(アクション後の再描画)が、まだ削除前のカートを表示することがありました。
- その直後のリクエストも古いことがあり、約 1 秒後からは空のカートになります。
- 3 回試して 1 回起き、1 回は正しく空になり、1 回はプローブ自体が途中で失敗しました。毎回は起きません。
- `updateTag` のタグは D1 に書き込まれています。OpenNext の composable cache も `updateTags` で書き込みを `await` しています。
- ローカルの workerd では再現しませんでした(いまの版でも同じです)。本番ではいまの版をまだ確かめていません。
- デバッグログに出る `'use cache'` の「cross-request invocation leader」(同じアイソレート内での呼び出しの重複排除)が関係している可能性がありますが、原因は特定していません。

**迂回策**

- e2e では、削除後に再読み込みしながら最終的に空になることを確認します(`expect().toPass()`)。
- e2e は楽観的更新の表示ではなく、Server Function の応答を待ってから次へ進みます(`clickAndWaitForAction`)。待たないと本番ではアクション完了前に移動してしまいます(これはテスト側の問題でした)。

### 迂回が要らなくなったもの

以前の版(Next.js `16.5.0-canary.28`、`@opennextjs/cloudflare` 1.20.13)では、次の 4 つにも迂回策が必要でした。いまの版では迂回策なしで動くので、すべて外しています。確認には e2e(11 件を 3 回ずつ)と、同時 66 件のドキュメント要求を使いました。

| 以前の問題                                                                                                            | 以前の迂回策                                                              | いまの状態                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Turbopack ビルドの Worker が動かない(OpenNext が足す `requireChunk` が、Turbopack ランタイムの同名の関数を上書きする) | `next build --webpack`                                                    | OpenNext がヘルパーの名前を `requireInlinedChunk` に変えた。`build` を `next build`(Turbopack)に変えた                                                       |
| `'use cache: remote'` のエントリが保存されない(OpenNext が KV のハンドラーを `default` にしか登録しない)              | `lib/remote-cache-handler.ts` で `remote` にも登録                        | OpenNext が `default` と `remote` の両方に登録する。デバッグログで remote のキーが `[KVIncrementalCache] get/set` される                                     |
| 圧縮された Resume Data Cache を workerd で展開できない(`Failed to parse postponed state`)                             | `experimental.disableResumeDataCacheCompression: true`                    | 圧縮したまま resume できる(エラー 0 件、`Resume Data Cache entry found` がログに出る)。どこで直ったかは確かめていない                                        |
| モジュール読み込みシグナルがリクエスト間で共有され、同時リクエストがハングする                                        | `scripts/patch-worker.ts`(ビルド後パッチ)と `lib/cross-request-timers.ts` | OpenNext がシグナルをリクエストごとに分けるパッチ(`patchModuleLoadingSignal`)を当てる。同時 66 件がすべて 200 で、ハングも別リクエストの I/O のエラーも 0 件 |

### `cf` CLI を使わず Wrangler にした理由

最初は `cf` CLI(`cloudflare.config.ts`)でデプロイしましたが、`cf` では OpenNext を扱えないため Wrangler に切り替えました。

- `cf build` / `cf deploy` は Next.js を検出すると vinext 向けに扱い、`npx next build` を実行します。その後 `Build Output Specification: no root config found at …/.cloudflare/output/v0/config.json` で失敗します。
  - デプロイには `wrangler build --experimental-new-config --experimental-cf-build-output` と `cf deploy --prebuilt` の手動実行が必要でした。
- `cf dev` も同じ理由で `next dev` を起動するため、Worker のローカル実行には結局 `wrangler dev` が必要でした。
- OpenNext の `populateCache` と `deploy` は Wrangler を呼びます。`cf` では KV への投入を自前で実装し直す必要がありました(`cf kv bulk put`)。
- `cf` にはライブのログ tail がありません。

### その他

- `next build` / `next dev` / workerd で出る `setTimeout()` に関する警告は想定どおりです。
- 本番: `https://realworld-opennext.wataru-chame-gon.workers.dev`(Wrangler でデプロイ、Version ID `3cc9331e-634f-43a0-89b2-011025708282`)。
