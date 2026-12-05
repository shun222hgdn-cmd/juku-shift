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
  - 講師（ログインなし）：閲覧と、〇の提出（**締切チェック付きの関数経由のみ**）と、意見箱への投稿だけ。シフト表は「公開済みの週」しか見えない
  - 運営（ログイン＋`private.user_roles` に admin 登録）：すべて
  - ログインしていても admin 登録が無いアカウント：何もできない
- 締切は **サーバー（DB関数 `submit_availability`）で判定**。画面を改造しても締切後は書き込めません。
- 意見箱は送信者を持たない設計。講師は共通アカウントなので DB 上も区別不能、日付も日単位だけ。

### 割り切っている点（トレードオフ）

- 講師はパスワード無しなので、**URL を知っている人は誰でも講師と同じことができます**（〇の提出・公開済みシフト表の閲覧・意見箱への投稿）。
  公開済みシフト表には生徒名が載るため、生徒名は苗字のみ等にする運用を推奨。URL は講師の LINE グループ内だけで共有してください。
  気になってきたら「講師ごとの4桁PIN」や共通パスワードを追加するのが次の一手です。
- 生徒名は自由入力（生徒マスタは持たない）。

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

DB を変更したときは `supabase/migrations/00N_*.sql` を本番の SQL Editor で実行し、`schema.sql` にも同じ内容を反映します（schema.sql は新規構築用の全体定義）。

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
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`（publishable key）, `VITE_SCHOOL_NAME`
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
supabase/schema.sql   テーブル・RLS・関数をまとめて定義
tests/                自動テスト
```
