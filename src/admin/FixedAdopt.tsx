import { useState } from "react";
import { api, type Teacher } from "../api";
import {
  ErrorBox,
  Loading,
  errorMessage,
  useLoad,
  useToast,
} from "../components/ui";
import { DAY_LABELS } from "../lib/dates";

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

  return (
    <section className="card">
      <div className="sec-head">
        <h2>固定で入れる曜日・時限</h2>
        {waiting > 0 && <span className="badge warn">未採用 {waiting}</span>}
      </div>
      <table className="list fx-admin">
        <tbody>
          {rows.map(({ t, slots }) => (
            <tr key={t.id}>
              <td>
                <b>{t.name}</b>
              </td>
              <td>
                <div className="fx-chips">
                  {slots.map((f) => {
                    const k = `${t.id}#${f.dow}#${f.period}`;
                    return (
                      <button
                        key={k}
                        className={`fx-chip${f.adopted ? " on" : " wait"}`}
                        disabled={busy === k}
                        aria-pressed={f.adopted}
                        onClick={() =>
                          toggle(t.id, f.dow, f.period, !f.adopted)
                        }
                      >
                        {DAY_LABELS[f.dow - 1]}
                        {f.period}
                        <small>{f.adopted ? "採用中" : "採用する"}</small>
                      </button>
                    );
                  })}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {none > 0 && (
        <p className="muted small">ほかの{none}人はまだ登録していません</p>
      )}
    </section>
  );
}
