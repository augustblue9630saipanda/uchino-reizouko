# うちの冷蔵庫 | Alexa 家庭内テスト

日本語のカスタムスキルで ja-JP.json をビルドする。一般公開しない。

## Supabase HTTPS 版

1. supabase/migrations/20261228010000_alexa_pantry.sql を適用後、画面を更新する。Lambda 用の setup.sql は併用しない。
2. supabase/config.toml の alexa-pantry だけ verify_jwt=false。supabase functions deploy alexa-pantry で配置する。Amazon SDK で署名を検証し、時刻の差を150秒以内に制限する。サーバー内でのみ Supabase の既定の秘密鍵を使用する。
3. Alexa の「エンドポイント」で HTTPS を選び、デフォルトにプロジェクト URL + /functions/v1/alexa-pantry を指定。開発テストで「うちの冷蔵庫を開いて」と入力する。
4. 管理者が、依頼者自身のテストで表示された8桁と対象家庭を確認する。番号と期限で fridge_voice.pending の行を一意に絞り、削除と同一トランザクションで token_hash と対象家庭の UUID を fridge_voice.links に登録する。自動承認しない。期限は30分。未承認の在庫操作は拒否される。連携解除は該当する links 行を削除する。同じアカウントでの話者識別は行わない。
5. テスト用の買い物追加と重複防止を確認してから、Echo で試す。「なくなった」は一致する在庫が一件の場合のみ削除する。複数一致なら買い物だけ追加する。個数は少・並・多とは独立。未登録の在庫に個数を指定すると新規作成する。処理履歴は次の操作時に7日を超えた分を消す。

## テスト

deno test --allow-env --allow-sys=ca alexa/edge_test.ts と、@electric-sql/pglite@0.6.4 を入れて node alexa/db_test.mjs を実行。実機からの署名検証と本番の応答時間は別途確認する。index.js、setup.sql、test.mjs は旧 Lambda 試作専用。
