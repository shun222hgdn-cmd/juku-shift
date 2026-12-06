import { addDays, deadlineLabel, weekLabel, weekStartOf, todayJST, type Settings } from '../lib/dates'

/** 提出のきまり（希望提出画面の下に折りたたんで置く） */
export function SubmitRules({ settings }: { settings: Settings }) {
  const example = addDays(weekStartOf(todayJST()), 21)
  return (
    <details className="rules">
      <summary>提出のきまり・シフトの決まり方</summary>
      <div className="rules-body">
        <dl>
          <dt>パスワード</dt>
          <dd>初めて開いたときに自分で決めたものです。忘れたら運営に「リセットしてください」と伝えると、新しく決め直せます。右上の名前を押すと、この端末からログアウトします。</dd>
          <dt>出し方</dt>
          <dd>入れる時限を押して〇にし、「提出する」を押します。締切までは何度でも直せます。入れない週も「この週は入れない」で提出してください。</dd>
          <dt>締切</dt>
          <dd>
            対象週の月曜の{settings.deadline_days}日前です（{weekLabel(example)} の週なら {deadlineLabel(example, settings)}）。締切後はアプリから変更できないので、「チャット」で運営に連絡してください。
          </dd>
          <dt>入力期間</dt>
          <dd>今日から約{settings.max_days_ahead}日先の週まで出せます。</dd>
          <dt>公開</dt>
          <dd>シフトは対象週のおよそ1週間前に「シフト表」に載ります。自分の担当は黄色で表示されます。</dd>
          <dt>決まり方</dt>
          <dd>〇を出した人のうち、最近の担当が少ない人から優先して組んでいます。生徒の科目や相性で調整することもあります。</dd>
        </dl>
      </div>
    </details>
  )
}
