# 個別塾 シフト提出・管理アプリ

講師が「入れる時限」に〇をつけて提出し、運営がそれを見ながらシフトを組んで公開するアプリです。
GitHub Pages（画面）＋ Supabase（データベース・ログイン）で動きます。サーバー代は無料枠で収まります。

## なぜ作るか（解決したい課題）

- 今：事務局がスプレッドシートで組み → PDF → 全体LINE。
- 問題：よく入る講師ばかりが使われ、他の講師は入れない・入り方も分からない → 離職の一因。
- このアプリでの対策
  1. **公平性の見える化**：運営画面で、候補講師を「直近4週の割当が少ない順」に並べ、「〇は出しているのに入れていない講師」を警告。
  2. **ルールの明文化**：締切・公開の流れ・組み方の方針を講師画面の「使い方」に明記。
  3. **匿名の意見箱**：不満を辞める前に拾う。回答を講師に公開できる。

## 業務の流れ

| いつ | 誰が | 何をする |
|---|---|---|
| 対象週の約1か月前〜 | 講師 | 「希望提出」で〇をつけて提出（何度でも修正可） |
| 対象週の月曜の **14日前 0:00** | 自動 | 締切。講師はアプリから変更不可（サーバー側で拒否） |
| 締切後〜 | 運営 | 「提出状況」で未提出者を確認・催促文をコピー → 「シフト作成」で割当 |
| 対象週の約1週間前 | 運営 | 「講師に公開する」→ 講師は「シフト表」で確認・PDF保存 |

週の区切りは **月〜土**（日曜休み）。時限は 1限 9:30〜 ～ 8限 20:00〜21:25 の8コマ。
締切日数・何日先まで入力できるか・お知らせ文は運営の「設定」タブで変更できます。

生徒は運営の「生徒」タブで名前と学年（小1〜高3）を登録します（同じ学年ならまとめて登録可）。シフト作成では登録済みの生徒を小学生／中学生／高校生に分けて選び、シフト表には「山田(中2)」のように学年つきで載ります。新年度（4月）に「学年を1つ上げる」を1回押すと全員が進級し、高3は卒業として在籍から外れます。

## 技術構成

| 層 | 採用 | 理由 |
|---|---|---|
| 画面 | React 19 + TypeScript + Vite | 画面数が多く状態も多いので型で守る。ビルドが速い |
| ホスティング | GitHub Pages（GitHub Actions で自動デプロイ） | 無料。push するだけで公開 |
| DB・ログイン | Supabase（PostgreSQL + Auth） | 無料枠で十分。RLS で権限をDB側で強制できる |
| PDF | html2canvas + jsPDF | 日本語フォントを埋め込まずに済む（画像として出力、A4横・約200KB） |
| テスト | Vitest | 締切・週の計算・公平性ロジックを自動テスト |

### セキュリティ設計（大事なところ）

- GitHub Pages は誰でも見られる静的サイトなので、**画面側のチェックは信用しない**前提。
- **講師はログイン不要**（URL を開くだけ）。**運営だけ**が Supabase Auth のメールアドレス＋パスワードでログインします。
- 権限は DB の **RLS（行レベルセキュリティ）** で強制：
  - 講師（ログインなし）：閲覧と、〇の提出（**締切チェック付きの関数経由のみ**）と、意見箱への投稿だけ。シフト表は「公開済みの週」しか見えない。生徒一覧（`students`）は読めず、見えるのは公開済みシフトに載った生徒名だけ
  - 運営（ログイン＋`private.user_roles` に admin 登録）：すべて
  - ログインしていても admin 登録が無いアカウント：何もできない
- 締切は **サーバー（DB関数 `submit_availability`）で判定**。画面を改造しても締切後は書き込めません。
- 意見箱は送信者を持たない設計。講師は共通アカウントなので DB 上も区別不能、日付も日単位だけ。

### 割り切っている点（トレードオフ）

- 講師はパスワード無しなので、**URL を知っている人は誰でも講師と同じことができます**（〇の提出・公開済みシフト表の閲覧・意見箱への投稿）。
  公開済みシフト表には生徒名が載るため、生徒名は苗字のみ等にする運用を推奨。URL は講師の LINE グループ内だけで共有してください。
  気になってきたら「講師ごとの4桁PIN」や共通パスワードを追加するのが次の一手です。
- シフトに載る生徒名は保存した時点の学年で固定されます（進級後に過去のシフト表の学年は変わりません）。

## セットアップ手順

### 1. Supabase

1. https://supabase.com で新しいプロジェクトを作成（Region: Tokyo）。
   ※ 無料プランは「有効なプロジェクト2つまで」です。
2. **SQL Editor** で `supabase/schema.sql` を全部貼り付けて Run。
3. **Authentication → Sign In / Providers** で「Allow new users to sign up」を **OFF**。
4. **Authentication → Users → Add user → Create new user** で運営用ユーザーを作成（Auto Confirm にチェック）。講師用アカウントは不要。
5. `supabase/setup_roles.sql` のメールアドレスを書き換えて SQL Editor で Run（admin の行が出ればOK）。
6. 講師名はアプリの「講師」タブから追加（まとめて入れるなら `supabase/seed_teachers.sql` を編集して Run）。

運営のパスワードを忘れたときは、運営ログイン画面ではなく Supabase の Authentication → Users から変更するか、ユーザーを作り直して `setup_roles.sql` を再実行します。

DB を変更したときは `supabase/migrations/0NN_*.sql` を足して本番の SQL Editor で実行し、`supabase/tools/dump_schema.sql` を本番で実行して `schema.sql` を書き出し直します。`schema.sql` は本番から書き出した最新の全体定義（古い版の積み重ねは `supabase/history/schema_history.sql`）。

LINE の鍵などの秘密の値は `schema.sql` に入っていません。新しく作るときは別途 `line_config` に入れます。

### バックアップと戻し方

- 毎日 4:00（日本時間）に全データを `private.backups` に自動保存し、30日分残します（`supabase/migrations/041_backups.sql`）。止まったら運営画面の上に出ます。
- 運営画面の「設定 → バックアップ」で、今のデータを JSON でダウンロードできます（パソコンに控えを置く用。パスワード・LINE の設定・講師だけのグループは入りません）。
- **戻すとき**（Supabase の SQL Editor で）：

```sql
-- 1. どの時点に戻すか選ぶ
select id, taken_at at time zone 'Asia/Tokyo' as 日時, note from private.backups order by id desc;
-- 2. 戻す（全部の表がその時点の中身に置き換わる。戻す直前の状態も自動で保存される）
select private.restore_backup(<id>);
```

  戻したあとで「やっぱり元に戻す」ときは、1 で「戻す前の自動保存」の id を選んで同じように戻します。
- Supabase のプロジェクトごと消えた場合に備えるのは、ダウンロードした JSON です。運営のログイン（Authentication のユーザー）はバックアップに入りません。

### 2. ローカルで動かす

```powershell
copy .env.example .env.local   # 中身を Supabase の URL / anon key に書き換える
npm install
npm run dev
```

`.env.local` が無い状態で起動すると **デモモード**（ブラウザ内だけで動く・運営パスワード=`admin`）になります。事務局への説明用にも使えます。

### 3. GitHub Pages に公開

1. GitHub にリポジトリを作って push（リポジトリ名を変える場合も自動で追従します）。
2. リポジトリの **Settings → Pages → Source** を「GitHub Actions」に。
3. **Settings → Secrets and variables → Actions → Variables** に以下を登録：
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`（publishable key）
   （publishable / anon key は公開前提のキーです。secret / service_role キーは絶対に入れない）
4. main に push すると、テスト → ビルド → 公開 が自動で走ります。

## フォルダ構成

```
src/
  lib/dates.ts        週・締切の計算（すべて日本時間）
  lib/fairness.ts     公平性の集計・おすすめ順
  lib/pdf.ts          PDF出力
  api/                Supabase 版とデモ版（同じインターフェース）
  teacher/            講師画面（希望提出・シフト表・意見箱・使い方）
  admin/              運営画面（シフト作成・提出状況・公平性・意見箱・講師・設定）
supabase/schema.sql   本番から書き出した最新の全体定義（表・関数・RLS・自動処理）
supabase/migrations/  1回ごとの変更
supabase/tools/       schema.sql を書き出し直すための SQL
tests/                自動テスト
```
