# Lyricards

英語の歌詞から単語を抽出し、意味と日常例文をまとめる単語帳アプリです。

**Live (after first deploy):** `https://lyricards.<subdomain>.workers.dev`

## Features

- Apple Musicの公開メタデータを使った曲名・アーティスト検索
- Geniusへ移動して、利用権のある歌詞を手動で貼り付け
- `[Chorus]` やコピー時の広告文を除去
- 歌詞内の全ユニーク英単語を頻度順に抽出
- Datamuseから主要な意味を最大3件取得
- Tatoebaから日常的な例文を取得し、出典を表示
- 例文が取得できない場合も会話向けの予備例文を生成
- 学習済み単語の除外、サーバー保存、CSV書き出し

歌詞本文は保存しません。歌詞サイトのスクレイピングや歌詞全文の自動取得も行いません。

通信障害などでサーバーに保存できない場合は、同じブラウザに一時保存します。再接続や再読み込み時に、そのブラウザの同じ識別子でサーバーへの保存を再試行します。

## Development

Node.js 22.13以上が必要です。

```bash
npm install
npm run dev
```

`npm run dev` は起動時に `drizzle/` の未適用マイグレーションをローカル D1 に適用します。手動で SQL を実行する必要はありません。ローカルデータは `.wrangler/state` に保存され、再起動後も残ります。本番の D1 には接続しません。

```bash
npm run lint
npm test
npm run build
```

## Deploy to Cloudflare

Cloudflare Workers と D1 の無料枠でデプロイできます。

1. Cloudflare ダッシュボードの **Workers & Pages** で `workers.dev` のサブドメインを設定します。
2. 対象の Cloudflare アカウントに限定し、**Account → Workers Scripts → Edit** と **Account → D1 → Edit** の権限を持つ API トークンを作成します。
3. GitHub リポジトリの **Settings → Secrets and variables → Actions** に、API トークンを `CLOUDFLARE_API_TOKEN`、Cloudflare のアカウント ID を `CLOUDFLARE_ACCOUNT_ID` として登録します。
4. `main` への push または **Actions → Deploy to Cloudflare → Run workflow** でデプロイします。ワークフローは D1 データベース `lyricards` を再利用し、なければ作成します。マイグレーションの適用後、Worker をデプロイします。

`wrangler.json` のデータベース ID はローカル用の仮の値です。デプロイ時にワークフローが実際の ID に置き換えるので、リポジトリに ID を登録する必要はありません。

旧 ChatGPT Sites から D1 のデータやブラウザの識別子は自動で引き継がれません。切り替え前に、旧サイトの「CSVを書き出す」で既存の単語帳をバックアップしてください。

### Sentry tracing

API tracing is disabled unless the Worker has a runtime `SENTRY_DSN` binding.
For local development, put it in the gitignored `.dev.vars` file (never in a
`VITE_*` variable). Optional bindings are `SENTRY_TRACES_SAMPLE_RATE` (0–1,
default `1`; invalid values fall back to `1`) and `SENTRY_ENVIRONMENT` (default
`production`; use `development` locally).

The custom `worker.ts` entry wraps vinext with `@sentry/cloudflare`. Only
`/api/*` requests are instrumented, named by method and pathname without query
parameters. Outgoing fetches have `http.client` child spans; Sentry flushes via
the execution context's `waitUntil`, without delaying responses.
Both errors and transactions omit request headers, cookies, user IP addresses,
and request/upstream URL query strings.

For production, use Cloudflare Workers & Pages → lyricards → Settings →
Variables and Secrets (`SENTRY_DSN` as a secret, the other two as text
variables).
Local `.dev.vars` values are not deployed.

## Stack

- Vinext / React / TypeScript
- Cloudflare Workers / D1
- iTunes Search API
- Datamuse API
- Tatoeba API

## Data model

```ts
type Entry = {
  id: string
  song: string
  artist: string
  words: Word[]
  createdAt: string
}
```

歌詞原文は保存せず、抽出した単語・意味・例文だけを保存します。保存データは匿名のブラウザ識別子ごとに分離されます。

## Copyright

楽曲情報のみAppleの公開検索APIから取得します。歌詞はユーザー自身が利用権を確認したうえで入力してください。商用利用や歌詞の自動取得には、権利者または正式な歌詞提供事業者との契約が必要です。

Tatoeba由来の例文には、アプリ内で作者・原文URL・ライセンス表記を付けています。

## License

[MIT](LICENSE)
