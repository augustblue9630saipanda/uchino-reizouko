# うちの冷蔵庫の音声操作（家庭内テスト）

「アレクサ、うちの冷蔵庫を開いて」の後に「牛乳なくなった」「食パン買っといて」「卵あと三個」。食材の個別登録は不要。聞き取りは日本語の AMAZON.Food に依存する。略称の補正は setup.sql の限定ルールのみ。Gemini にデータを送らない。

## 導入順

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

## 一覧と削除
20261230010000_alexa_lists.sql も適用し、alexa-pantry を再配置して ja-JP.json をビルドする。
「冷蔵庫の中身を教えて」「買い物リストを読んで」で各6件。「続き」で次へ。購入済みは除外。
「冷蔵庫に牛乳ある」「買い物リストに牛乳ある」で照会。品名は既存の正規化後に一致したものだけ。
「冷蔵庫から牛乳を消して」「買い物リストから牛乳を消して」は同じ会話で確認後に1件だけ削除。
一覧直後のみ「牛乳を消して」でも対象を引き継ぐ。確認時に「いいえ」で中止。同名複数・変更済みは中止。
従来の「なくなった」は確認なしで在庫から外して買い物に追加。単純な削除とは別の操作。
