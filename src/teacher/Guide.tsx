import type { ReactNode } from 'react'
import { Modal } from '../components/ui'
import { addDays, deadlineLabel, weekLabel, weekStartOf, todayJST, type Settings } from '../lib/dates'

/** 提出のきまり（希望提出画面の下に折りたたんで置く） */
export function SubmitRules({ settings }: { settings: Settings }) {
  const example = addDays(weekStartOf(todayJST()), 21)
  return (
    <details className="rules">
      <summary>提出のきまり</summary>
      <div className="rules-body">
        <dl>
          <dt>パスワード</dt>
          <dd>
            初めて開いたときに自分で決めたものです。忘れたら運営に「リセットしてください」と伝えると、新しく決め直せます。右上の名前を押すと、この端末からログアウトします。
          </dd>
          <dt>出し方</dt>
          <dd>入れる時限を押して〇にし、「提出する」を押します。締切までは何度でも直せます。入れない週も「この週は入れない」で提出してください。</dd>
          <dt>締切</dt>
          <dd>
            対象週の月曜の{settings.deadline_days}日前です（{weekLabel(example)} の週なら {deadlineLabel(example, settings)}
            ）。締切後はアプリから変更できないので、「チャット」で運営に連絡してください。
          </dd>
          <dt>入力期間</dt>
          <dd>今日から約{settings.max_days_ahead}日先の週まで出せます。</dd>
          <dt>公開</dt>
          <dd>シフトは対象週のおよそ1週間前に「シフト表」に載ります。自分の担当は黄色で表示されます。</dd>
        </dl>
      </div>
    </details>
  )
}

/** 講師向けの使い方。項目ごとに開いて読む */
const HOWTO: { title: string; steps: ReactNode[] }[] = [
  {
    title: '希望を出す',
    steps: [
      '上の週を選び、入れる時限を押して〇にします。',
      '「この内容で提出」を押します。締切までは何度でも直せます。',
      '曜日や時限の見出しを押すと、その列・行をまとめて〇にできます。「前の週と同じにする」で前の週の〇を写せます。',
      '入れない週も、〇なしのまま「この週は入れない」で提出してください。',
      '週のボタンに、締切まであと何日かが出ます。',
    ],
  },
  {
    title: 'いつもの授業（毎週固定）',
    steps: [
      '「希望を出す」の下の「固定で入れる曜日・時限」に、毎週入れる曜日と時限を登録します。',
      '運営が採用すると、毎週の希望に最初から入ります。',
      'その週だけ休むときは、その時限を押して「休」にしてから提出します。',
    ],
  },
  {
    title: 'シフト表',
    steps: [
      '公開された週のシフトが見られます。曜日を押すか、横にスライドして日を切り替えます。',
      '自分の担当は色つきで表示されます。',
      '行けなくなった授業は「代わりを探す」を押すと、ほかの講師に急募が出ます。代わりが決まるまでは「取り下げる」で戻せます。',
    ],
  },
  {
    title: 'LINE通知',
    steps: [
      '「シフト表」の下の「前日のシフト通知」で「つなぐ」を押します。',
      '「友だち追加」を押して公式LINEを追加し、「番号を送る」で表示された番号を送ります。',
      'つながると、勤務の前日18時ごろにLINEが届きます。「止める」でいつでも止められます。',
    ],
  },
  {
    title: '急募',
    steps: [
      '代わりの講師を探している授業が出ます。入れるときは「入れます」を押します。',
      '運営が決めると「あなたに決まりました」と表示され、シフト表にも入ります。',
    ],
  },
  {
    title: '勤怠',
    steps: [
      '日付を押し、その日のコマ数を＋−で入れます。事務作業は5分ずつ入れられます。',
      '「保存」を押すと記録されます。5か月前の月まで直せます。',
      'コマ給と事務の時給を入れると、その月の給与の目安が出ます。この設定は自分の端末にだけ保存され、運営には送られません。',
    ],
  },
  {
    title: 'チャット・科目・意見箱',
    steps: [
      'チャット：運営に個別に相談できます。締切後にシフトを変えたいときもここから連絡します。',
      '教えられる科目：自分が教えられる科目と学年を登録します。',
      '意見箱：運営への意見を匿名で送れます。',
    ],
  },
  {
    title: '困ったとき',
    steps: [
      'パスワードを忘れたら、運営に「リセットしてください」と伝えると決め直せます。',
      '右上の名前を押すと、この端末からログアウトします。',
      '名前が一覧にないときは、運営に連絡してください。',
    ],
  },
]

export function HowTo({ settings, onClose }: { settings: Settings; onClose: () => void }) {
  const example = addDays(weekStartOf(todayJST()), 21)
  return (
    <Modal title="使い方" onClose={onClose}>
      <p className="howto-lead">
        毎週、締切までに入れる時限を出します。締切は対象週の月曜の{settings.deadline_days}日前です（{weekLabel(example)} の週なら{' '}
        {deadlineLabel(example, settings)}）。
      </p>
      <div className="howto">
        {HOWTO.map((s, i) => (
          <details key={s.title} className="rules" open={i === 0}>
            <summary>{s.title}</summary>
            <ol className="rules-body howto-steps">
              {s.steps.map((x, j) => (
                <li key={j}>{x}</li>
              ))}
            </ol>
          </details>
        ))}
      </div>
    </Modal>
  )
}
