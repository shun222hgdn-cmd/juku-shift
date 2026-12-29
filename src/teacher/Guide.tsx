import { useRef, useState, type ReactNode } from 'react'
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
const HOWTO: GuideSection[] = [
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
      '運営から「コマ記録リンク」が届いたら、名前とコマ数を押すだけで今日の分を記録できます。この画面の勤怠と同じ記録です。',
      'コマ給と事務の時給を入れると、その月の給与の目安が出ます。この設定は自分の端末にだけ保存され、運営には送られません。',
    ],
  },
  {
    title: 'チャット・科目・意見箱',
    steps: [
      'チャット：上の切り替えで「運営」と「講師だけ」を選べます。「運営」は運営と1対1、「講師だけ」は講師全員のグループです。',
      '締切後にシフトを変えたいときは「運営」から連絡します。',
      '教えられる科目：自分が教えられる科目と学年を登録します。',
      '意見箱：運営への意見を匿名で送れます。',
    ],
  },
  {
    title: '安心して使うために（運営ができないこと）',
    steps: [
      '〇（希望）：決められるのはあなただけです。運営の画面には、あなたの〇を変える機能はありません。',
      'シフト：運営がシフトを組むとき、〇を出していない講師には「〇なし」の警告が出ます。ただし、採用された「いつもの授業」は〇として扱われます。',
      'いつもの授業：運営は採用するかどうかを決めるだけで、あなたの代わりに曜日・時限を登録することはできません。登録を変えると、運営のチャットに自動で連絡が届きます。',
      '勤怠：運営の画面は見るだけで、書き換える機能はありません。ただし「コマ記録リンク」はパスワードがないので、リンクを知っている人は誰の「今日のコマ数」でも記録できます。違う数字があれば、この画面で直せます。',
      '給与の目安：コマ給・時給・金額はこの端末の中だけで計算し、運営にもサーバーにも送りません。',
      'パスワード：暗号化して保存しているので、運営にも見えません。運営にできるのはリセットだけです（リセットするとすべての端末でログアウトします）。',
      '意見箱：名前は記録されず、送った日だけが残ります。運営が回答を全員に公開することがありますが、誰が送ったかは分かりません。',
      'チャット（運営）：あなたと運営だけのやりとりで、ほかの講師には見えません。',
      'チャット（講師だけ）：講師どうしのグループで、運営の画面には表示されません。どちらのチャットも1か月たつと自動で消えます。',
      '急募：「入れます」は手を挙げるだけです。運営が1人を選ぶまでは決まらず、それまでは取り消せます。',
      'ほかの講師の画面に出るのは、公開されたシフト表（誰がどの授業か）だけです。あなたの〇・勤怠・教えられる科目は出ません（コマ記録リンクには、名前と「記録ずみ」かどうかだけが出ます）。',
      'LINE：届くのは、勤務の前日18時ごろのシフト通知だけです。',
    ],
  },
  {
    title: '困ったとき',
    steps: [
      'パスワードを忘れたら、運営に「リセットしてください」と伝えると決め直せます。',
      '右上の名前を押すと、この端末からログアウトします。',
      '名前が一覧にないときは、運営に連絡してください。',
      'スマホを変えたときは、名前を選んで自分のパスワードを入れれば続きから使えます。給与の目安の設定だけは入れ直してください。',
      '締切後に希望を変えたいときや、公開後のシフトで困ったときは「チャット」で運営に連絡してください。',
    ],
  },
]

export type GuideSection = { title: string; steps: ReactNode[] }

/**
 * 使い方のモーダル（講師・運営で共通）
 * スマホ：項目を押して開く（1つずつ）。iPad・PC：左に目次、右に中身
 */
export function GuideModal({ lead, sections, onClose }: { lead: ReactNode; sections: GuideSection[]; onClose: () => void }) {
  const [sel, setSel] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)
  const pick = (i: number, toggle: boolean) => {
    setSel(toggle && sel === i ? -1 : i)
    // 開いた項目の頭が見えるようにする
    requestAnimationFrame(() => bodyRef.current?.querySelector(`[data-sec="${i}"]`)?.scrollIntoView({ block: 'nearest' }))
  }
  const shown = (i: number) => i === sel || (sel < 0 && i === 0)
  return (
    <Modal title="使い方" onClose={onClose} wide className="guide-modal">
      <p className="guide-lead">{lead}</p>
      <div className="guide">
        <nav className="guide-nav" aria-label="項目">
          {sections.map((s, i) => (
            <button key={s.title} type="button" className={shown(i) ? 'on' : ''} aria-current={shown(i)} onClick={() => pick(i, false)}>
              <span className="n">{i + 1}</span>
              {s.title}
            </button>
          ))}
        </nav>
        <div className="guide-body" ref={bodyRef}>
          {sections.map((s, i) => (
            <section key={s.title} data-sec={i} className={`guide-sec${i === sel ? ' open' : ''}${shown(i) ? ' shown' : ''}`}>
              <button type="button" className="guide-head" aria-expanded={i === sel} onClick={() => pick(i, true)}>
                <span className="n">{i + 1}</span>
                <span className="t">{s.title}</span>
              </button>
              {shown(i) && (
                <ol className="guide-steps">
                  {s.steps.map((x, j) => (
                    <li key={j}>{x}</li>
                  ))}
                </ol>
              )}
            </section>
          ))}
        </div>
      </div>
    </Modal>
  )
}

export function HowTo({ settings, onClose }: { settings: Settings; onClose: () => void }) {
  const example = addDays(weekStartOf(todayJST()), 21)
  return (
    <GuideModal
      lead={`毎週、締切までに入れる時限を出します。締切は対象週の月曜の${settings.deadline_days}日前です（${weekLabel(example)} の週なら ${deadlineLabel(example, settings)}）。`}
      sections={HOWTO}
      onClose={onClose}
    />
  )
}
