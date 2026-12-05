import { addDays, deadlineLabel, weekLabel, weekStartOf, todayJST, type Settings } from '../lib/dates'

export function Guide({ settings }: { settings: Settings }) {
  const example = addDays(weekStartOf(todayJST()), 21)
  return (
    <section className="card guide">
      <h2>シフトの出し方・決まり方</h2>

      <h3>1. 〇をつけて提出する</h3>
      <ol>
        <li>「希望提出」で週を選び、入れる時限をタップして〇にします（日曜は休みのため月〜土）。</li>
        <li>「提出する」を押すと運営に届きます。締切までは何度でも変更できます。</li>
        <li>その週に入れない場合も「この週は入れない で提出」を押してください。運営が「未提出」と区別できます。</li>
      </ol>

      <h3>2. 締切</h3>
      <ul>
        <li>対象の週の<b>{settings.deadline_days}日前</b>（月曜基準）で締め切られ、それ以降はアプリから変更できません。</li>
        <li>例：{weekLabel(example)} の週 → 締切 {deadlineLabel(example, settings)}</li>
        <li>入力できるのは今日から約{settings.max_days_ahead}日先の週までです。</li>
      </ul>

      <h3>3. シフト表の公開</h3>
      <ul>
        <li>運営がシフトを組み、対象週のおよそ1週間前に公開します。「シフト表」タブで確認・PDF保存ができます。</li>
        <li>自分の担当コマは黄色で表示されます。</li>
      </ul>

      <h3>4. シフトの組み方の方針</h3>
      <ul>
        <li>運営の画面では、〇を出した講師が<b>直近の出勤コマ数が少ない順</b>に表示され、特定の人に偏らないように組んでいます。</li>
        <li>〇を多く出すほど入れる可能性は上がります。生徒の科目・相性などで調整することもあります。</li>
        <li>気になることは「意見箱」から匿名で送ってください。</li>
      </ul>
    </section>
  )
}
