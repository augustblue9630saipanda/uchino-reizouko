# うちの冷蔵庫の音声操作（家庭内テスト）

「アレクサ、うちの冷蔵庫を開いて」の後に「牛乳なくなった」「食パン買っといて」「卵あと三個」。食材の個別登録は不要。聞き取りは日本語の AMAZON.Food に依存する。略称の補正は setup.sql の限定ルールのみ。Gemini にデータを送らない。

## Supabase HTTPS 方式（推奨、AWS アカウント不要）

下の手順1〜3を使用。トークンの保管先は Lambda の代わりに Supabase の Edge Function Secrets とする。手順4は不要。

- 対象のプロジェクトで ALEXA_SKILL_ID、ALEXA_USER_ID（テスト画面の context.System.user.userId）、ALEXA_VOICE_TOKEN を設定する。認証情報はログに出さない。
- supabase/config.toml を使い supabase functions deploy alexa-pantry を実行。外部から呼び出すこの関数だけ JWT 検証を無効にし、Amazon SDK の署名検証と時刻検証を行う。
- Alexa のエンドポイントに HTTPS を選び、対象プロジェクト URL の末尾に /functions/v1/alexa-pantry を付けて設定。テストで署名検証、応答時間、テスト用家庭の更新を確認後、手順5へ。署名確認に失敗した場合は検証を無効化せずにログで原因を確認する。
- deno test --allow-env alexa/edge_test.ts は拒否処理と検証後のモック呼び出しを確認する。実署名やホスト環境での動作は別途確認する。

## 共通準備と Lambda を使用する場合の導入順

1. Echo と同じアカウントで Alexa 開発者コンソールに日本語カスタムスキルを作成し、独自ホスティングを選択。JSON エディターで ja-JP.json を保存してビルド。開発テスト専用としストア公開しない。
2. 検証用 Supabase で ingredients の id と household_id が UUID、category が「その他」「卵・乳製品」を受け付け、作成者など必須列と削除時の外部キーが既存アプリの動作に合うことを確認。setup.sql を適用してからアプリを更新する。逆順では在庫取得が失敗する。
3. 管理者が検証用の家庭を確認し、以下を SQL Editor で一回実行。結果のトークンは Lambda の環境変数だけに保管し、チャット・Git・ブラウザ側コードに貼らない。

```sql
with secret as materialized (select replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','') as t),
added as (insert into fridge_voice.links(token_hash,family)
 select sha256(convert_to(t,'UTF8')), '対象の家庭UUID'::uuid from secret returning family)
select t from secret,added;
```

4. AWS Lambda の Node.js 22、ハンドラー index.handler に index.js を配置。Alexa Skills Kit トリガーを対象スキル ID に限定し、その ARN をスキルのエンドポイントに設定。公開 URL は不要。環境変数 SKILL_ID、USER_ID（開発シミュレーターのリクエスト JSON の context.System.user.userId）、VOICE_TOKEN、SUPABASE_URL（末尾スラッシュなし）、PUBLISHABLE_KEY（公開用キーのみ）を設定。アカウント単位で制限するため、同じ Echo の話者ごとの識別はしない。
5. 開発シミュレーターで試し、実機で食材名とアプリの再読み込み後の結果を照合。実家庭への切り替えはテスト後に行う。切断は該当家庭の fridge_voice.links 行を削除。アプリを戻すときは先に旧画面に戻す。

## 動作とテスト

「なくなった」は一致する在庫が一件のときだけ在庫行を削除。複数一致では買い物のみ。個数は目安とは独立し、編集画面で解除可能。未登録の在庫への個数指定は新規作成。履歴は非公開スキーマで次回利用時に7日超を削除。購入履歴からの推測や個数の献立への換算は行わない。

隔離した作業用ディレクトリで npm install --no-save @electric-sql/pglite@0.6.4 を実行し、node alexa/test.mjs で簡易スキーマ上の Lambda と SQL の連携を確認。音声認識や本番制約の検証は別途必要。
