<div align="center">
  <a href="#">
    <h1 style="font-size: 4rem;">📧</h1>
    <h1>Email Explorer (多言語対応フォーク)</h1>
  </a>
</div>

<p align="center">
    <em>A modern, full-stack email client running entirely on Cloudflare Workers</em>
</p>

> **このリポジトリについて**
> 本リポジトリは [G4brym/email-explorer](https://github.com/G4brym/email-explorer)（MIT License）を元にした多言語対応（i18n）フォークです。
> オリジナルの著作権表示・ライセンス条項は `LICENSE` ファイルにそのまま保持しています。多言語化は本フォークで追加した変更です。

## 多言語対応について

画面は **73言語** で使えます。ログイン画面を含むどの画面からでも右上のセレクタで切り替えられ、選んだ言語はブラウザの localStorage に残ります。

**まだ何も選んでいない初回だけ**、ブラウザの言語設定（`navigator.languages`）を見て、対応するものがあればその言語で開きます。無ければ日本語です。**保存された選択が常に優先**されます — 言語を選ぶのは意思表示であり、端末の設定がそれを覆してはならないためです（`resolveBrowserLocale` と `initialLocale.test.ts`）。ブラウザは国を送ってくる（`zh-TW`）のにこちらは字体で持っている（`zh-Hant`）ので、その対応付けだけは表で持っています。

対象は、東アジア6言語、ヨーロッパ42言語、西アジア・中東4言語、南アジア13言語、東南アジア8言語です。「どの言語が重要か」という判断ではなく、地域ごとに線を引いて機械的に決めています。後から見て検証できる基準のほうが、好みで選んだ一覧より維持しやすいためです。

**西アジア・中東**は、その地域の国家公用語のうち**ヨーロッパに既に入っているもの**（欧州評議会加盟国であるアルメニア・アゼルバイジャン・ジョージア・トルコ・キプロス）を除いた残りです。残るのはアラビア語・ヘブライ語・ペルシア語・クルド語の4つ。ペルシア語をここに置いたのは、国連の統計上の区分では南アジアに入るものの、それ以外のどの読み方でもこの地域に属し、本フォークの「南アジア」はインド亜半島を指しているためです。

クルド語が線の内側に入る根拠は、**イラク憲法第4条**がアラビア語と並ぶ公用語と定めている、その一点です。したがって採るべきはイラクおよびクルディスタン地域政府の書記標準である**中央クルド語（ソラニー、`ckb`）**で、ペルシア・アラビア文字・RTLです。話者数で上回る**クルマンジー（北部クルド語 `ku`、ラテン文字、LTR）は、どの国の公用語でもない**ため、バスク語・ウェールズ語・フェロー語をヨーロッパから外したのと同じ規則で線の外側になります。文字も書字方向も違うので1つのカタログでは賄えません（`zh-Hans`/`zh-Hant`、`nb`/`nn` と同じ構図ですが、国家公用語なのは片方だけです）。

ヨーロッパの線引きは**主権国家の公用語・国語**で、地図には欧州評議会の加盟国を使っています。Հայերեն・Azərbaycan dili・ქართული・Türkçe が入っているのはそのためです。バスク語・ウェールズ語・フェロー語のような州や地域の公用語はこの線の外側です。Rumantsch はスイスの国語なので内側に入ります。ノルウェー語を Norsk bokmål と Norsk nynorsk の2つで持つのは、中国語を字体で2つに分けたのと同じ理屈で、どちらもノルウェーの公式な書記標準だからです。

| 地域 | 言語 |
|---|---|
| 東アジア | 日本語, 한국어, Монгол, 廣東話, 简体中文, 繁體中文 |
| ヨーロッパ | Azərbaycan dili, Беларуская, Български, Bosanski, Català, Crnogorski, Čeština, Dansk, Deutsch, Ελληνικά, English, Español, Eesti, Suomi, Français, Gaeilge, Hrvatski, Magyar, Հայերեն, Íslenska, Italiano, ქართული, Lëtzebuergesch, Lietuvių, Latviešu, Македонски, Malti, Norsk bokmål, Nederlands, Norsk nynorsk, Polski, Português, Rumantsch, Română, Русский, Slovenčina, Slovenščina, Shqip, Српски, Svenska, Türkçe, Українська |
| 西アジア・中東 | العربية, کوردیی ناوەندی, فارسی, עברית |
| 南アジア | বাংলা, ગુજરાતી, हिन्दी, ಕನ್ನಡ, മലയാളം, मराठी, नेपाली, ଓଡ଼ିଆ, ਪੰਜਾਬੀ, සිංහල, தமிழ், తెలుగు, اردو |
| 東南アジア | Filipino, Bahasa Indonesia, ខ្មែរ, ລາວ, Bahasa Melayu, မြန်မာ, ไทย, Tiếng Việt |

中国語は `zh` ひとつではなく **`zh-Hans` 简体中文 と `zh-Hant` 繁體中文 の2つ**で持っています。読み手が選ぶ必要があるのは国ではなく字体だからです。**`yue` 廣東話 はさらに別立て**にしました。香港・マカオの公用語であり、書き言葉としても繁体字の書き換えでは済まず、語彙と文法が違うためです。

各言語の短い概要を [`docs/readme/`](docs/readme/README.md) に1言語1ファイルで置いています。README全文の翻訳ではありません。全文を73言語ぶん維持するのは現実的ではなく、古びた訳文が並ぶくらいなら短くても正しいほうがよいと判断しました。

### 実装上の約束ごと

- ダッシュボード（`packages/dashboard`）は [vue-i18n](https://vue-i18n.intlify.dev/) を使用しています。翻訳文字列は `packages/dashboard/src/locales/<code>.json` に1言語1ファイルで置き、キー構成は `en.json` と完全に一致させます（キーの数は `en.json` が決め、`messages.test.ts` が全カタログの一致を検査します）。
- **選択肢に出す言語は `locales/registry.ts` が唯一の情報源**です。カタログが無い言語を登録することも、登録されていないカタログを置くこともできません。`locales/messages.test.ts` が両方向を検査して落とします。英語へ素通しで落ちる言語を選択肢に出すくらいなら、出さないほうがましだからです。
- **カタログの値に `@` と `|` を書いてはいけません。** vue-i18n は `@` をリンクキー、`|` を複数形の区切りとして解釈するため、素で入れるとそのメッセージは描画時にコンパイルエラーになります。厄介なのは、ビルドも型検査も他のテストも緑のまま画面だけが落ちることです（実際に `recipient@example.com` をプレースホルダに入れて作成画面を丸ごと壊しました）。`messages.test.ts` は全カタログの全メッセージを実際にコンパイルして、これを検出します。
- カタログは `import.meta.glob` で**必要になった言語だけ**取得します。初回ロードでは既定言語と英語のフォールバックだけを読み、言語を選んだ時点でそのチャンクを1つ取りに行きます。73言語を最初から読むと初回の転送量が跳ね上がるためです。
- 右横書きは**アラビア語・中央クルド語・ペルシア語・ヘブライ語・ウルドゥー語の5言語**です。`registry.ts` の `dir: "rtl"` が `<html dir>` に反映され、**レイアウトは左右反転します**。方向を持つ余白・位置・枠線は論理プロパティ（`ms-`/`me-`/`ps-`/`pe-`/`start-`/`end-`/`border-e`）で書いてあり、行き先を指す矢印は `rtl:-scale-x-100` で向きを返します。中央寄せの `left-1/2` と `-translate-x-1/2` は左右対称なので物理のままです。
  
  RTL が1言語だった間はここを後回しにしていました。69分の1では実害が測れなかったためです。アラビア語を足した時点でその理由が消えたので、同じコミットで直しています。
- `apiErrors` のキーだけはサーバが返す英語文字列そのままです（対応表として使うため）。値のみ翻訳しています。

### Worker が送信するメールについて

- **Worker が送信するメール**（`packages/worker/src/mail-templates.ts`：パスワード再設定・メールアドレス変更の確認）も**73言語すべてに対応しています**。2通で文面が同じ2文（リンクのコピー案内と有効期限）は `EMAIL_CHANGE` 側で書かず `PASSWORD_RESET` から取っているので、この半分は原理的にズレません。

  `MAIL_LOCALES` は**UIの73言語と同じ集合でなければなりません**。ダッシュボードは表示中のロケールをそのまま送り、Worker 側は `z.enum(MAIL_LOCALES)` で検証するため、リストから漏れたコードは日本語にフォールバックするのではなく **400 で弾かれ、メールが1通も送られません**。しかも画面には「アカウントがあればリンクを送りました」と出るので気づけません（実際に、UIを72言語に増やしたときこのリストが3言語のままで、66言語でパスワード再設定が死んでいました）。`packages/dashboard/src/locales/mailLocales.test.ts` が両者の集合一致を検査します。

## 自分の環境で動かす

**このリポジトリはフォークして使います。** ファイルを写し取る必要はありません。フォークして、GitHub のリポジトリ変数とシークレットをいくつか設定すれば、`main` への push でご自身の Cloudflare アカウントにデプロイされます。

手順は **[docs/deploying-your-own.md](docs/deploying-your-own.md)** にまとめてあります。

GitHub 側で設定する値は次のとおりです。**どれも追跡されているファイルには入りません**。そのため、後から本リポジトリの更新をフォークに取り込んでも（GitHub の **Sync fork**、または upstream を fetch して merge）、設定が衝突することはありません。

| 種別 | 名前 | 内容 |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | Cloudflare の API トークン |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare のアカウント ID |
| Secret（任意） | `PRODUCTION_URL` | **通常は設定しません**。デプロイの最後のステップは、wrangler がデプロイ時に示した配備先（`workers.dev` のアドレス）に、いま配信されているのが今回ビルドしたものかを確かめます。アドレスはログに出しません。wrangler が配備先を示さない場合（`workers.dev` を切り、ルートも無い場合）と、独自ドメインをログから伏せたい場合だけ設定します |
| Variable | `WORKER_NAME` | Worker 名。公開URLもこれで決まります |
| Variable | `R2_BUCKET_NAME` | メールと添付を置く R2 バケット名 |
| Variable（任意） | `VAPID_PUBLIC_KEY` | プッシュ通知の公開鍵。**通常は設定しません**。Worker は公開鍵を秘密鍵から求めます。これは公開点を含まない秘密鍵のときだけ使う代わりの値で、デプロイが作る鍵では使われません |
| Secret または Variable（任意） | `ACCOUNT_RECOVERY_FROM` | パスワード再設定メールの差出人。**通常は設定せず、デプロイ後に `/root` で設定します**（値はバケットの `settings/account-recovery.json` に保存されます）。ここで設定すると `/root` の設定より優先され、`/root` にその旨が表示されます。設定するならシークレットを推奨します（変数は公開されるデプロイログに出るため）。両方あればシークレットが使われます |

プッシュ通知の秘密鍵は、どこにも設定しません。デプロイのとき Worker に鍵が無ければ、ランナーで作って Worker のシークレット（`VAPID_PRIVATE_KEY`）にそのまま入れます。鍵がある Worker では何もしません。GitHub にも、ログにも残りません。以前の手順で GitHub のシークレット `VAPID_PRIVATE_KEY` を設定した場合は、もう使われていないので削除してください。削除するまで、デプロイのたびに警告が出ます。Worker の鍵はそのまま残るので、通知は届き続けます。

`PRODUCTION_URL` と `ACCOUNT_RECOVERY_FROM` がシークレットなのは秘密だからではなく、公開リポジトリの Actions ログでシークレットの値だけが `***` に伏せられるためです。

Resend の API キーだけはここに含みません。**各自が自分の画面（管理者は `/admin`、特権管理者は `/root`）で設定します**（後述）。

変数を設定しなかった項目は、`packages/worker/dev/wrangler.jsonc` に書かれている既定値、つまり**本デプロイの値**がそのまま使われます。デプロイのログは、項目ごとに「設定値を使ったか、既定値のままか」を1行ずつ出すので、初回はそこを確認してください。

仕組みとしては、`packages/worker/scripts/apply-deployment-config.mjs` がデプロイ時に **ランナー上のコピーだけ** を書き換えています。チェックインされている `wrangler.jsonc` は本物の設定のままなので、`wrangler dev` もテストもそれを読みます。生成ファイルを別に持つと、開発時に読むものと CI がデプロイするものが食い違うため、この形にしています。

> **本デプロイのリソース名について**
> Worker名・R2バケット名・公開URL（`email-explorer-ja.<subdomain>.workers.dev`）は、リポジトリ名とは別に `email-explorer-ja` のままです。
> Worker名を変更すると別のWorkerとして作成され、Durable Objectに保存されている全メールが引き継がれないため、意図的に据え置いています。
> 公開URLを変えたい場合は、Worker名の変更ではなくカスタムドメインの割り当てを使用してください。

> **上流の `template/` を削除しました。**
> 上流には「これをコピーして自分のWorkerを作る」ための `template/` があり、その `package.json` は npm の `email-explorer@^1.0.4` を入れる作りでした。それは**上流のパッケージ**であって、本フォークの成果（73言語対応・添付・バックアップ・迷惑メール判定など）は一切含まれません。フォークして配布する形にした以上、そこにあること自体が誤解を招くので外しました。

### CI／デプロイの実行タイミング

GitHub Actions の消費分数を抑えるため、`main` への push で走るワークフローは **Deploy to Cloudflare の1つだけ**です。

| ワークフロー | 実行タイミング | 内容 |
|---|---|---|
| **Deploy to Cloudflare** | `main` への push（`docs/**`（`docs/readme/**` は除外しない）・`README.md`・`LICENSE`・`.editorconfig` のみの変更を除く）、Pull Request（変更したパスに関係なく常に）、手動 | lint → build → テスト → デプロイ |

Pull Request では Deploy to Cloudflare の `build-and-check` ジョブだけが走り、デプロイは `main` への push か、`main` での手動実行のときだけ行われます。以前あった Build ワークフローは、この `build-and-check` と同じ lint → build → テストを二重に回していたので削除しました。

上流のnpmリリース自動化（Release / Changeset Check）は削除しました。本フォークはCloudflareへのデプロイで配布しており、`email-explorer` のnpmパッケージ名は上流のものだからです。

`main` へ push すれば、そのままCloudflareへデプロイされます。上の除外に当たるファイルだけを変えた push ではワークフロー自体が走らず、チェックもデプロイも行われません（デプロイしたい場合は Actions から Deploy to Cloudflare を手動実行してください）。例外は `docs/readme/` で、`readmeDocs.test.ts` がそこを読むため、ここだけの変更でもワークフローが走り、テストを通ればデプロイまで進みます。

## バックアップと復元

**バックアップ**は設定画面の「mbox形式で書き出す」です。メールボックス全体を mbox 形式で書き出します。受信したメールは保存してある生データそのまま、ここで作成したメールは添付ファイルを含めて再構成して書き出します。連絡先も、ファイルの先頭に 1 通のメールとして入ります。`contacts.vcf` を添付したメールなので、他のメールソフトやスマホでも取り込めます。

**復元**は同じ設定画面の「バックアップからの復元」です（**管理者にのみ表示**されます）。書き出した mbox を読み込み、**元のフォルダ・既読・スター・日時のまま**メールを戻します。アーカイブにあってメールボックスに無いフォルダは作成します。

- **2回実行しても安全です。** 各メールは書き出し時のIDを持ち歩き、Worker は既に復元済みのメールを `duplicate` として返して何も書きません。途中で失敗した復元は、そのままもう一度実行すれば続きから埋まります。
- 分割はブラウザ側で行い、**1通ずつ** `POST /api/v1/admin/mailboxes/:mailboxId/import` に投げます。mbox はメールボックスと同じ大きさになり得るので、1リクエストには載りません。1通ずつなら進捗も出せます。
- 復元したメールには、書き出し時のIDそのものではなく、**そのIDと復元先のメールボックスから作った、そのメールボックス専用のID**を振ります。R2 のキーはメールボックス別ではないので、元のIDのままだと、別のメールボックスに残っている元のメールとキーを共有してしまいます。以前は「そのIDで R2 に何も無ければ使う」としていましたが、添付の無い送信済みメールは R2 に何も置かないため見分けられず、元のメールボックスから復元先の生データを読む・上書きする・消すことができていました。同じIDからは毎回同じIDが作られるので、重複排除はどのメールボックスでも効きます。
- **連絡先は、無い人だけを足します。** 同じアドレスの連絡先が既にあれば、今あるほうを残します。連絡先の件数は、メールの通数とは別に表示します。

書き出し側は、メール本体には無い情報を独自ヘッダで持ち回ります。他のクライアントは知らないヘッダを無視するので、Thunderbird などでもそのまま読めます。

| ヘッダ | 内容 |
|---|---|
| `X-Email-Explorer-Id` | 保存時のID。復元の冪等性はこれで担保されます |
| `X-Email-Explorer-Folder` | フォルダ**名**（IDではありません。日本語名のフォルダのIDはランダムなuuidで、他のメールボックスでは意味を持たないため） |
| `X-Email-Explorer-Read` / `-Starred` | 既読・スター |
| `X-Email-Explorer-Date` | メールボックスが記録した日時 |
| `X-Email-Explorer-Contacts` | 連絡先を入れた 1 通の印。その 1 通の先頭の行にだけ書き、復元も先頭の行だけを見ます。届いたメールが同じヘッダを持っていても、連絡先とは読みません |

### 送信メールのAPIキー

外部への送信は Resend を通ります。その API キーは**人ごと**に持ち、各自が自分の画面で設定します（管理者は `/admin`、特権管理者は `/root`）。以前は GitHub Actions のシークレットから毎デプロイ `wrangler secret put` で流し込んでいましたが、交換のたびに GitHub を開いて再デプロイする必要がありました。

- **誰のメールかで、誰の鍵で送るかが決まります。** メールボックスからの送信はその持ち主の鍵、パスワード再設定やアドレス変更の確認メールは、その本人の鍵です。特権管理者自身の再設定メールも、特権管理者の鍵で送ります。
- **予備の鍵はありません。** 以前は、配備全体で 1 つの鍵（人ごとの鍵にする前の名残）と、Worker の環境変数 `RESEND_API_KEY` を予備として読んでいました。どちらも、ある人のメールを本人以外の鍵で送るもので、人ごとの鍵にした目的と反するため外しました。自分の鍵を設定していない人は送信できず、画面にそう表示されます。
- **鍵は画面に返しません。** API が答えるのは「設定済みかどうか」だけです。セッションを盗まれても鍵は盗まれません。
- **自分の鍵しか見えず、設定もできません。** 他人の鍵の有無も答えません。セッション無しには 401。
- **公開エンドポイント `GET /api/v1/settings` には載せません。** そこはログイン前に読めるので、送信が設定済みかどうかすら教える理由がありません。
- 空文字で保存すると保存済みの鍵を消します。空文字を鍵として保存はしません（`Bearer ` を送って全メールが理由不明に失敗するため）。

**この方式で弱くなる点を明記します。** Worker secret は書き込み専用で、Cloudflare の管理画面からも読み出せません。R2 に置くと平文でバケットに載り、**Cloudflare アカウントを持つ者は読めます**。ただしそれは自動バックアップの設計時点で既に「守れない」と明記した線の外側です。その線の内側 ── このアプリの管理者パスワードが漏れた場合 ── では実質中立で、そもそもその人物はその管理者のメールボックスを読め、そのメールボックスとして送れます（他の人のメールボックスには届きません）。

### 添付ファイルの送信

作成画面からファイルを添付できます。合計 **20 MB** まで。Resend の上限は40MBですが、base64 で 4/3 に膨らむこと、そして25MB あたりで弾く受信サーバーが多いことから、ここで断る方が先で届かないよりましだという判断です。上限超過は送信前に拒否します（符号化済みの本文を無駄に送らないため）。

**一時保存に添付は含まれません。** 下書きAPIが添付を受け取らないためで、その旨を添付一覧の下に出しています。

添付のバイト列は `base64ToBytes`（`packages/worker/src/base64.ts`）で復号します。`atob()` が返すのは文字列で、それを R2 に `put` すると UTF-8 で符号化され、**0x80 以上のバイトが2バイトに膨らんで壊れます**。Resend には base64 のまま渡るので送信自体は正常に届き、壊れるのは自分側の控えだけ ── ダウンロード、mbox エクスポート、バックアップからの復元です。送信者は気づく理由がなく、気づいた頃には原本がありません。

この破損は作成画面に添付UIが無かったため一度も発火していませんでしたが、UIを付けた瞬間に効き始めるものでした。既存の添付テストが全て `test.txt` だったのが見落とした理由です ── ASCII は、壊れた実装と正しい実装の結果が一致する唯一の入力です。`attachment-bytes.test.ts` は 0x89 から 0xFF までを含むバイト列で往復を確認します。

### 自動バックアップ

設定画面で有効にすると、**毎日 / 毎週 / 毎月**の間隔でメールボックス全体を mbox として R2 の `backups/<メールボックス>/` に書き出します。保存数を超えたぶんは古いものから消えます。cron は1日1回（18:00 UTC＝03:00 JST）発火し、メールボックスごとの頻度設定で「今回書き出すか」を判断します。

書き出しは R2 の**マルチパートアップロード**で行います。R2 は長さの分からないストリームを受け付けないため、また全体をメモリに載せるとメールボックスの大きさに上限ができてしまうためです（バックアップが最も要る大きなメールボックスほど失敗する）。

#### この機能が守るもの、守らないもの

**管理者（メールボックスの持ち主）がバックアップを消す手段はありません。** バックアップ単体の削除エンドポイントもボタンも無く、メールボックスを削除しても（完全削除を選んでも）アーカイブは残ります。管理者の操作で消えるのは保存数を超えたぶんの回転だけです。したがって**管理者のパスワードが漏れた場合**、攻撃者はメールを破壊できてもその写しは壊せず、メールは戻せます。これがこの設計が想定している脅威です。

**例外は特権管理者（root）による人の削除です。** `/root` で人を削除すると、その人のログイン・メールボックス・メール・原本・添付と一緒に、**そのメールボックスの全アーカイブも消えます**。人ごとの削除ロック（既定で有効）を外し、さらに2回確認してからでないと実行できませんが、これは誤操作を防ぐもので権限ではありません。root のパスワードやセッションが漏れた場合、バックアップは守れません。

**Cloudflare アカウントの喪失や乗っ取りは守れません。** それを持つ者はこのアプリを一切通らず R2 に直接届きます。バックアップは元のメールと同じバケットにあります。

回転から2つの帰結があります。

- **メールを空にして待てば、良い写しは回転で流れていきます。** 件数だけで回していた頃、かかる時間は「頻度 × 保存数」でした（毎日×30なら猶予は30日）。30日は気づける保証としては短いので、件数とは別に**直近12か月それぞれの最新1個を残す**世代を足しました。猶予はおよそ1年になります。
- したがって**保存数を下げることは、1周期遅れの削除ボタン**になります。そのため**保存数は増やせるだけで、減らせません**（`mergeMailboxSettings` が拒否します）。下げるには Cloudflare 側の権限が要ります。代償は、大きくしすぎた保存数の保管コストを下げられないことです。**月次の世代は設定にせず定数**（`MONTHLY_TIERS`）にしてあります。下げられるつまみは、それ自体が1周期遅れの削除経路だからです。

#### なぜ「急に小さくなったら回転を止める」ではないのか

同じ穴を塞ぐ案として、新しいアーカイブが直前より極端に小さければ回転を止める、という方法がまず思いつきます。採りませんでした。

|  | 縮小検知 | 月次の世代 |
|---|---|---|
| ゆっくり削除（1日10%ずつ）に効くか | 効かない | 効く |
| 誤検知 | 迷惑メールの一括削除・ゴミ箱を空にする等で発生 | 起きない |
| 閾値の調整 | 必要。正しく当てるのが難しい | 不要 |
| 猶予 | 頻度 × 保存数 | 約1年 |
| 費用 | — | 最大12個ぶんの保管料 |

判断を持たない仕組みは、判断を間違えません。世代化は縮小検知が守る範囲を完全に含みつつ、日常の片付けを障害に変えません。

なお、**アプリ側の細工より確実な手段は Cloudflare 側にあります**（R2 のバケットロック等でオブジェクト自体を一定期間削除不能にする）。この環境から検証できていないため未採用ですが、使えるならそちらが本筋です。

**最終実行の結果（成功／失敗・件数・時刻）を設定画面に出します。** 黙って止まったバックアップは、無いバックアップより悪いためです。「3月から動いていない」がログを見に行かずに分かります。

### 迷惑メールの自動削除

設定画面で有効にすると、**迷惑メールフォルダに入ってから指定した日数を過ぎたメール**を毎日削除します。ゴミ箱への移動ではなく完全な削除で、メール本体・添付・R2 に置いた原本まで消えます。自動バックアップと同じ 1 日 1 回の cron が駆動します。

#### なぜ完全削除で構わないのか

**同じ実行の中で、バックアップを先に、削除を後に行うからです**（`scheduled-run.ts`）。今夜消えたメールは今夜のアーカイブに入っているので、そのアーカイブが残っている限り戻せます。順序が逆なら、削除の数分後に取られたアーカイブが「そのメールが無い最初の写し」になり、どこにも写しのない完全削除になります。

この順序を型で縛る方法はない（同じ関数の中の2つの呼び出しでしかない）ので、**テストで縛っています**。`scheduled-order.test.ts` は呼び出し順ではなく結果を見ます ── 削除されたメールが、その実行が書いたアーカイブの中にあること。

**順序だけでは足りないので、アーカイブの有無も見ます。** 今夜のアーカイブが無いことはあります（バックアップが失敗した、途中で打ち切られた、毎週・毎月の設定で今夜は対象外だった）。そのため自動バックアップが有効なメールボックスでは、**バケットにある最新のアーカイブより前に届いたメールだけ**を削除し、アーカイブが1つも無い間は何も消しません（`newestArchiveAt`、`spam-purge.test.ts`）。「届いた」は受信時に記録した `received_at` で判断し、メールの `date` は使いません。復元したメールは何年も前の日付を持っていて、それで比べると、どのアーカイブにも入っていないのに入っていることになるためです。

**自動バックアップが無効なら、この保証はありません。** その場合は設定画面に「このまま削除されたメールは、どこにも残りません」と出ます。

#### 保持日数について

**下げられます。** 自動バックアップの保存数は「下げられない」ことがその機能の要点でしたが、ここでは事情が違います ── 消えるのは迷惑メールで、しかもバックアップが先に走っています。

下限は 1 日で、0 日は選べません。「毎晩、迷惑メールフォルダを空にする」は保持方針ではなく、その朝に誤判定で入ったメールを誰も出社する前に失う方法です。上限は 365 日、未設定・空欄は 30 日です。**空欄を 0 と読まないのが要点で**、`Number("")` も `Number(null)` も 0 なので、素直に書くと「入力欄を消して保存したら 1 日」になります（`normalizeRetentionDays`）。

#### 日付の読み方

**日数は、メールが迷惑メールフォルダに入った時刻から数えます。** その時刻は `spam_since` に記録され、フォルダから出ると消えます。以前はメール自体の日付（`date`）から数えていたため、古い日付のメールを今日迷惑メールに移すと、その夜のうちに消えていました。`spam_since` を持つ前から迷惑メールフォルダにあったメールだけは、従来どおりメールの日付で数えます。

**読めない日付のメールは消しません。** 比べる時刻は解析してから比較し、解析できないものは残します（`expiredSpamIds`）。特にメールの日付で数える古いメールでは、インポートしたメールが元の `Date:` ヘッダを持ち、`+09:00` のようなオフセット付きだったり、そもそも壊れていたりします。文字列として比較すると、同じ時刻でも並ぶ位置が変わって別のメールが消えます。永遠に残る迷惑メールの保管コストと、消えたメールを比べた結果です。

**最終実行の結果（成功／失敗・件数・時刻）を設定画面に出します。** 黙って止まった削除は、開くまで気づきません。

### 既存メールサーバーからの移行（IMAPインポート）

過去メールの取り込みにも同じ `POST /api/v1/admin/mailboxes/:mailboxId/import`（管理者専用・送信は行わずメールを保存するAPI）が使えます。`folder` はフォルダIDでも表示名でも解決し、無ければ作成します。

かつて `tools/imap-migration/` に置いていたIMAP移行スクリプトと、それを実行するGitHub Actionsワークフローは削除しました。
移行が完了して不要になったこと、そして移行元ホスト・移行先URL・対象メールアドレスといった運用先固有の情報を
公開リポジトリに残す理由がないためです。必要になった場合はコミット `44dbb99` 時点の履歴から取り出せます。

<p align="center">
    <a href="https://github.com/G4brym/email-explorer/commits/main" target="_blank">
      <img src="https://img.shields.io/github/commit-activity/m/G4brym/email-explorer?label=Commits&style=social" alt="Email Explorer Commits">
    </a>
    <a href="https://github.com/G4brym/email-explorer/issues" target="_blank">
      <img src="https://img.shields.io/github/issues/G4brym/email-explorer?style=social" alt="Issues">
    </a>
    <a href="https://github.com/G4brym/email-explorer/blob/main/LICENSE" target="_blank">
      <img src="https://img.shields.io/badge/license-MIT-brightgreen.svg?style=social" alt="Software License">
    </a>
</p>

# Email Explorer

Email Explorer is a full-stack, serverless email client that runs entirely on your own Cloudflare account: Workers, R2 and Durable Objects hold it, Email Routing brings mail in, and Resend sends it out.

This fork is deployed by forking it -- see **[Deploying your own](docs/deploying-your-own.md)**. Upstream's one-click button and `template/` install upstream's npm package, which carries none of this fork's work, so they are not offered here.

## Table of Contents

- [Overview](#overview)
- [Why Email Explorer?](#why-email-explorer)
- [Key Features](#key-features)
- [Prerequisites](#prerequisites)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [Documentation](#documentation)
- [Architecture](#architecture)
- [Production Ready Features](#production-ready-features)
- [Testing](#testing)
- [Roadmap & Future Enhancements](#roadmap--future-enhancements)
- [Known Limitations](#known-limitations)
- [Security](#security)
- [Contributing](#contributing)
- [Support](#support)
- [License](#license)

## Quick Links

- 📖 **[User Guides](docs/features/index.md)** - Complete documentation for all features
- 🚀 **[Getting Started](#getting-started)** - Deploy in minutes
- 🔐 **[Authentication](docs/features/authentication.md)** - Setup your first account
- 🔑 **[Account Recovery](docs/features/account-recovery.md)** - Password reset via email
- 👥 **[Admin Panel](docs/features/admin-panel.md)** - Accounts (root) and your own settings
- ⚙️ **[Configuration](#configuration)** - Customize your deployment

## Overview

Email Explorer gives you a private, self-hosted email solution with a user-friendly web interface. By leveraging the Cloudflare ecosystem, it offers a cost-effective and scalable alternative to traditional email hosting. All your data is stored securely in your own R2 buckets and Durable Objects, giving you full control over your information.

### Screenshots

<div align="center">
  <img src="docs/home.png" alt="Email Explorer Home" width="600" />
  <p><em>Mailbox management and email list view</em></p>
</div>

<div align="center">
  <img src="docs/new-email.png" alt="Email Composer" width="600" />
  <p><em>Rich text email composer with formatting options</em></p>
</div>

## Why Email Explorer?

**🔒 Privacy First**
- All data stays in YOUR Cloudflare account
- No third-party tracking or analytics
- You control your data completely

**💰 Cost-Effective**
- Runs on Cloudflare's generous free tier
- Pay only for what you use beyond free limits
- No monthly subscription fees

**⚡ Performance**
- Built on Cloudflare's global edge network
- Fast loading times worldwide
- Serverless architecture scales automatically

**🎨 Modern Experience**
- Clean, intuitive interface
- Rich text email composition
- Mobile-responsive design

**🛠️ Easy Setup**
- Fork, set a few repository variables, push
- The first account to register runs the deployment
- Everything else is set on the deployed site

> **Note:** Sending goes through [Resend](https://resend.com/), with each person's own API key entered on the site. Receiving goes through [Cloudflare Email Routing](https://developers.cloudflare.com/email-routing/).

> **Note:** Mail is accepted only for a mailbox that exists. Create the mailbox in the app first; mail to any other address is rejected rather than filed where nobody looks.

## Key Features

- **🔒 Secure & Private**: Self-hosted on your Cloudflare account. No third-party tracking; mail is read by a third party only if you turn on the optional Claude spam check for a mailbox.
- **🔐 Authentication**: The first account to register is root, which runs the deployment and makes everybody else's accounts; sessions end with a password change or reset.
- **👥 Multi-User Support**: Each person holds their own mailboxes and nobody else's; a person can sign in with more than one address.
- **✍️ Rich Text Editor**: Full-featured WYSIWYG editor with formatting, colors, links, lists, and more - just like Gmail or Outlook.
- **↩️ Reply & Forward**: Reply to sender, reply all, or forward emails with automatic quoting and threading support.
- **✉️ Email Management**: Send, receive, and organize emails with a clean and intuitive interface.
- **📁 Folder Organization**: Create custom folders to organize your emails.
- **📎 Attachment Support**: View and download attachments directly in the browser.
- **🔍 Search**: Find emails in a mailbox by words in the subject or body, narrowed by sender, recipient, folder or date.
- **📧 Contacts**: An address book for each mailbox: search, add and edit contacts, add the sender of a message, and pick recipients from it as you type.
- **⚡ Serverless Architecture**: Each mailbox is its own Durable Object for optimal performance and isolation.

## Prerequisites

Before deploying Email Explorer, make sure you have:

- **Cloudflare Account** - [Sign up for free](https://dash.cloudflare.com/sign-up)
- **Domain Name** - Added to your Cloudflare account
- **Email Routing** - [Enable Email Routing](https://developers.cloudflare.com/email-routing/) for receiving emails
- **Resend account** - For sending mail (optional: without it you can read but not send)
- **Node.js 20.19+ or 22.12+** - For local development (not required for deployment); Vite needs one of these

**Cloudflare Services Used:**
- Workers (Compute)
- Durable Objects (State management)
- R2 (Object storage)
- SQLite inside each Durable Object (not D1, which is not used)
- Email Routing (Receive emails)
- Resend (Send emails; outside Cloudflare)

Most of these services have generous free tiers that are sufficient for personal use.

## Getting Started

Follow **[Deploying your own](docs/deploying-your-own.md)**: fork this
repository, set its repository variables and secrets, and push. Every push to
`main` deploys, after lint, build and both test suites have passed.

### Configuration

Email Explorer uses a factory function pattern for configuration. A
deployment's options live in `packages/worker/dev/index.ts` (in your fork,
your copy of it); the per-deployment values -- Worker name, bucket, recovery
sender -- are set in GitHub instead, and a deploy gives the Worker its
push-notification key when it has none; see
[Deploying your own](docs/deploying-your-own.md):

```typescript
// Recommended: Smart Mode (Default)
export default EmailExplorer({
  // auth.registerEnabled not specified = smart mode.
  // No accountRecovery: root sets the password-reset sender on /root.
  // Written here, it is inherited by every fork of yours.
})
```

**Smart Mode (Recommended):**
- The first account to register becomes root
- Registration closes after it
- Root creates everybody else's accounts on `/root`
- Each person then creates their own mailboxes

**Other Modes:**
```typescript
// Open Registration (Development/Testing)
export default EmailExplorer({
  auth: {
    registerEnabled: true  // Anyone can register
  }
})

// With Account Recovery
export default EmailExplorer({
  accountRecovery: {
    fromEmail: 'noreply@example.com'  // Email address to send password reset links from
  }
})
```

There is no option that turns sign-in off. There used to be
(`auth.enabled: false`), and it turned off the check that you hold a mailbox
along with it, so anybody who could guess an address could read, delete and
send as that mailbox. A configuration that still passes it is signed in like
any other.

**Configuration Options:**

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `auth.registerEnabled` | boolean | `undefined` (smart mode) | Control user registration |
| `accountRecovery.fromEmail` | string | `undefined` | A password-reset sender in code. Normally not used: root sets the sender on `/root` |

**Account Recovery:**
- When configured, users can reset forgotten passwords via email
- The `fromEmail` address must be on a domain your Resend account can send from
- Normally the sender is set by root on `/root`; with none anywhere, "forgot password" is off
- The `ACCOUNT_RECOVERY_FROM` repository variable or secret, when set, takes precedence over `/root`, which takes precedence over this option
- See [Account Recovery Guide](docs/features/account-recovery.md) for more details

### First-Time Setup

1. **Deploy your worker** with smart mode enabled (default)
2. **Visit your worker URL** in a browser
3. **Register the first account** - this is root. Use an address that will
   not be one of this deployment's mailboxes, not even one of yours: root is
   a person of its own, and a mailbox at its sign-in address is refused
   (see [Authentication](docs/features/authentication.md#the-first-account))
4. **Create the other accounts** on `/root`
5. **Each person creates their mailboxes** and enters their Resend key on `/admin`

### Roles

- **Root** makes and deletes accounts. It does not see anybody's mailboxes,
  and the role cannot be handed on -- only given a spare address on root's own
  account, which asks for root's password.
- **Administrator** is everybody else: they create their own mailboxes, hold
  them, and add or remove the addresses they sign in with.

## Documentation

Comprehensive user guides are available for all features:

- **[Feature Documentation](docs/features/index.md)** - Complete user guides
  - [Authentication Guide](docs/features/authentication.md) - Account creation, login, and security
  - [Account Recovery Guide](docs/features/account-recovery.md) - Password reset via email
  - [Admin Panel Guide](docs/features/admin-panel.md) - Accounts, sign-in addresses and sending keys
  - [Rich Text Editor Guide](docs/features/rich-text-editor.md) - Email formatting and composition
  - [Reply & Forward Guide](docs/features/reply-forward.md) - Email responses and threading

For developers:
- **[AGENTS.md](AGENTS.md)** - Architecture, layout and development guide

## Architecture

Email Explorer is built with modern web technologies:

**Backend (Worker):**
- **Hono** - Fast, lightweight web framework
- **Cloudflare Durable Objects** - Distributed state management
- **Cloudflare R2** - Object storage for attachments
- **Durable Object SQLite** - Each mailbox's messages, folders and contacts
- **Cloudflare Email Routing** - Receiving mail
- **Resend** - Sending mail

**Frontend (Dashboard):**
- **Vue.js 3** - Progressive JavaScript framework
- **TypeScript** - Type-safe development
- **Tailwind CSS** - Utility-first styling
- **TipTap** - Rich text editor
- **Pinia** - State management
- **Vite** - Fast build tooling

## Production Ready Features

✅ **Authentication & Security**
- Smart mode: the first account is root
- Session-based authentication: 30 days on a computer, and on a phone a year from its last use
- Password hashing with Web Crypto API
- HttpOnly, Secure, SameSite cookies
- Root and administrator roles; a mailbox is reached only by the person who holds it

✅ **Email Capabilities**
- Send and receive emails
- Reply and reply-all functionality
- Forward emails to others
- Rich text HTML composition
- Email threading headers on replies (In-Reply-To and References, from the original's Message-ID)
- Attachments: received, downloaded, and attached when composing (up to 20 MB in total)

✅ **User Management**
- Root creates and deletes accounts
- Each person holds their own mailboxes, and nobody else's
- More than one sign-in address per person

✅ **Organization**
- Custom folder creation
- Contact management
- Search within a mailbox (subject and body, by sender, recipient, folder or date)
- Email filtering and organization

## Testing

Two suites, both run by CI before a deploy:

- **Worker** — Vitest on `@cloudflare/vitest-plugin`, so tests run in
  the same runtime as production, against real Durable Object and R2 bindings.
- **Dashboard** — Vitest on jsdom, for logic that needs a DOM but no server
  (e.g. the HTML-to-plain-text conversion behind the composer's plain-text
  mode and the `text/plain` part of every outgoing message).

```bash
# Both suites -- what CI runs
pnpm test

# One suite at a time
pnpm test-worker
pnpm test-dashboard

# A single worker test file, or watch mode while developing
pnpm --filter email-explorer test auth
pnpm --filter email-explorer test --watch
```

**Test Coverage:**
- ✅ Authentication flows (registration, login, sessions)
- ✅ Password hashing, sign-in rate limiting, account-enumeration defences
- ✅ Admin operations (user management, access control)
- ✅ Email operations (send, receive, folders)
- ✅ Search and filtering
- ✅ Contacts and attachments
- ✅ Security validations
- ✅ HTML-to-plain-text conversion (quoting, stylesheet stripping, tables)

## Roadmap & Future Enhancements

Not implemented yet, roughly in the order they would be useful:

- [ ] Drafts saved automatically rather than only on "save draft"
- [ ] Attachments kept in a saved draft (a draft keeps the text, not the files)
- [ ] A threaded conversation view — messages already carry their threading
      headers, the list just doesn't group by them
- [ ] Email templates for quick responses
- [ ] Two-factor authentication (2FA)
- [ ] Keyboard shortcuts
- [ ] An emoji picker, and inserting a table in the rich-text editor (a table
      in a message being replied to is already kept)
- [ ] Uploading an image into a message body (there is no image button; an
      `<img>` with a URL written in the HTML source view is kept)


## Known Limitations

**Current Limitations:**
- No email draft auto-save (manual save only), and a saved draft does not keep
  attachments
- Image uploads not supported (an image by URL only, through the HTML source
  view)
- A mailbox belongs to the person who created it; there is no giving another
  person access to it. A person may create several mailboxes.
- Search looks inside one mailbox at a time

**Optional Features:**
- Password reset via email requires a sender, set by root on `/root`

**Browser Compatibility:**
- Modern browsers required (Chrome 111+, Firefox 128+, Safari 16.4+ -- the
  floor of Tailwind CSS 4, which the dashboard's styles are built with)
- JavaScript must be enabled
- Browser storage and cookies must be enabled: the session is kept in the
  browser and sent as a bearer token, and the session cookie is what signs in
  attachment downloads and `/docs`. A second cookie, `login_device`, is what
  lets a browser that has signed in before past a lock that somebody else's
  wrong guesses put on its address

Please report any issues on this fork's [GitHub Issues](https://github.com/worldwideskier-alpine/email-explorer-i18n/issues) page.

## Security

Email Explorer takes security seriously:

**🔐 Authentication Security**
- Passwords hashed with PBKDF2-SHA256, 100,000 iterations, per-user salt.
  Accounts created before this used an unsalted single-round SHA-256; those
  hashes are still accepted and are rewritten in place on the owner's next
  successful sign-in, so nobody has to reset a password.
- Sign-in is rate limited per address and per IP. The counters live in the
  auth Durable Object, so they hold across colos rather than resetting with
  every isolate. A browser that has signed in to an address before is
  counted on its own, so a stranger's wrong guesses lock out strangers and
  not the owner: it carries a random `login_device` cookie
  (`HttpOnly; Secure; SameSite=Strict`, sent only to the sign-in route,
  stored as a digest, replaced at every sign-in, and ended by a password
  change, a reset, root setting the password or a change of sign-in
  address). See
  [Authentication](docs/features/authentication.md#rate-limiting).
- Password reset is rate limited the same way and answers identically whether
  or not the address has an account, so it can't be used to find out which
  addresses are worth attacking.
- The OpenAPI schema and docs (`/openapi.json`, `/docs`) require a session
- The session cookie is `HttpOnly; Secure; SameSite=Strict`, and it signs in
  only a GET of an attachment, `/docs` and `/openapi.json` -- the requests
  that cannot carry a header. Every other API request needs the session as
  an `Authorization: Bearer` header, which a message's markup has no way to
  add. The flags do not protect the token from a script in the page (the
  dashboard keeps it in browser storage too); what does is that messages are
  shown in a sandboxed frame and no message's code runs in the page
- Sessions end after 30 days on a computer, and on a phone a year after the
  app was last opened there (root's always after 30 days); changing or
  resetting a password ends the account's other sessions
- Session tokens use cryptographic randomness

**🛡️ Data Protection**
- All data stored in YOUR Cloudflare account
- Email content rendered in sandboxed iframes
- No third-party data sharing beyond what you set up: outbound mail goes
  through Resend, and a mailbox given an Anthropic API key also sends its
  incoming mail (what passed the SPF/DKIM/DMARC check) to Claude for a spam
  verdict
- Root and administrator roles; a mailbox is reached only by the person who holds it

**🔒 Best Practices**
- Always use HTTPS (automatic with Cloudflare)
- Keep dependencies updated
- Weekly dependency updates proposed by GitHub Dependabot
- Comprehensive test coverage

**⚠️ Security Recommendations**
- Use strong, unique passwords (8+ characters)
- Enable Cloudflare's security features
- Regularly review user access permissions
- Log out from shared devices

**Report Security Issues:**
For security vulnerabilities, please email security issues privately rather than opening public issues.

## Contributing

We welcome contributions from the community! Here's how you can help:

**🐛 Bug Reports**
- Use this fork's [GitHub Issues](https://github.com/worldwideskier-alpine/email-explorer-i18n/issues) page
- Include reproduction steps
- Specify your environment (browser, Cloudflare setup)

**✨ Feature Requests**
- Check existing issues first
- Explain the use case and benefit
- Consider submitting a PR if you can implement it

**💻 Code Contributions**
1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Make your changes with tests
4. Commit your changes (`git commit -m 'Add amazing feature'`)
5. Push to the branch (`git push origin feature/amazing-feature`)
6. Open a Pull Request

**📖 Documentation**
- Help improve user guides
- Fix typos or clarify instructions
- Add examples and use cases

**Development Setup:**
```bash
# Clone the repository
git clone https://github.com/worldwideskier-alpine/email-explorer-i18n.git
cd email-explorer-i18n

# Install dependencies
pnpm install

# Lint, and both test suites (what CI runs)
pnpm lint
pnpm test

# Run the whole thing locally: build, then this deployment's Worker
pnpm build
cd packages/worker/dev && npx wrangler dev

# Or the dashboard alone, with hot reload
pnpm --filter email-explorer-dashboard dev
```

## Support

- **📖 Documentation**: Check [docs/features/](docs/features/) for user guides
- **💬 Discussions**: Use GitHub Discussions for questions
- **🐛 Issues**: Report bugs via GitHub Issues
- **📧 Email**: For security issues only

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

---

**Made with ❤️ for the self-hosted community**

If you find Email Explorer useful, please consider giving it a ⭐ on GitHub!
