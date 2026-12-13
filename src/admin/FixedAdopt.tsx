import { useState } from "react";
import { api, type Teacher } from "../api";
import {
  ErrorBox,
  Loading,
  errorMessage,
  useLoad,
  useToast,
} from "../components/ui";
import { DAY_LABELS, PERIODS } from "../lib/dates";

/** 運営：講師の「いつも入れる曜日・時限」を採用する。採用すると毎週その枠に自動で入る */
export function FixedAdopt({
  teachers,
  onChanged,
}: {
  teachers: Teacher[];
  onChanged: () => void;
}) {
  const toast = useToast();
  const { data, error, reload } = useLoad(() => api.listTeacherFixed(), []);
  const [busy, setBusy] = useState<string | null>(null);

  async function toggle(
    teacherId: string,
    dow: number,
    period: number,
    adopt: boolean,
  ) {
    const k = `${teacherId}#${dow}#${period}`;
    setBusy(k);
    try {
      const n = await api.adoptTeacherFixed(teacherId, dow, period, adopt);
      toast(
        adopt
          ? `採用しました${n ? `（シフト表に${n}コマ追加）` : ""}`
          : "採用をやめました",
      );
      reload();
      onChanged();
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      setBusy(null);
    }
  }

  if (error) return <ErrorBox message={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const rows = teachers
    .filter((t) => t.active)
    .map((t) => ({
      t,
      slots: data
        .filter((f) => f.teacher_id === t.id)
        .sort((a, b) => a.dow - b.dow || a.period - b.period),
    }))
    .filter((r) => r.slots.length > 0);
  const none = teachers.filter((t) => t.active).length - rows.length;
  const waiting = data.filter((f) => !f.adopted).length;

  async function adoptAll(teacherId: string, slots: typeof data) {
    for (const f of slots ?? []) {
      if (!f.adopted) await toggle(teacherId, f.dow, f.period, true);
    }
  }

  return (
    <section className="card">
      <div className="sec-head">
        <h2>固定で入れる曜日・時限</h2>
        {waiting > 0 && <span className="badge warn">未採用 {waiting}</span>}
      </div>
      <div className="tc-legend">
        <span><i className="tc-k fa-on">採用中</i></span>
        <span><i className="tc-k fa-wait">採用する</i>押すと採用</span>
        <span><i className="tc-k no" />登録なし</span>
      </div>
      <div className="tc-weeks">
        {rows.map(({ t, slots }) => {
          const at = new Map(slots.map((f) => [`${f.dow}_${f.period}`, f]));
          const wait = slots.filter((f) => !f.adopted).length;
          return (
            <section key={t.id} className="tc-week">
              <header>
                <b>{t.name}</b>
                {wait > 0 ? (
                  <button className="link" disabled={busy !== null} onClick={() => adoptAll(t.id, slots)}>
                    未採用{wait}件をすべて採用
                  </button>
                ) : (
                  <span className="muted">採用中 {slots.length}</span>
                )}
              </header>
              <table className="tc-grid">
                <thead>
                  <tr>
                    <th />
                    {DAY_LABELS.map((d) => (
                      <th key={d}>
                        <span>{d}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {PERIODS.map((p) => (
                    <tr key={p.no}>
                      <th>{p.start}</th>
                      {DAY_LABELS.map((d, i) => {
                        const f = at.get(`${i + 1}_${p.no}`);
                        if (!f) return <td key={d} className="no" />;
                        const k = `${t.id}#${f.dow}#${f.period}`;
                        return (
                          <td key={d} className="fa-cell">
                            <button
                              className={f.adopted ? "fa-on" : "fa-wait"}
                              disabled={busy === k}
                              aria-pressed={f.adopted}
                              aria-label={`${t.name} ${d}${p.no}限 ${f.adopted ? "採用をやめる" : "採用する"}`}
                              onClick={() => toggle(t.id, f.dow, f.period, !f.adopted)}
                            >
                              {f.adopted ? "採用中" : "採用する"}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
      {none > 0 && (
        <p className="muted small">ほかの{none}人はまだ登録していません</p>
      )}
    </section>
  );
}
