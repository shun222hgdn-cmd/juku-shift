import { useState } from "react";
import { api, type TeacherAuth, type TeacherFixed } from "../api";
import { errorMessage, useDialog, useToast } from "../components/ui";
import { DAY_LABELS, PERIODS } from "../lib/dates";

const key = (dow: number, period: number) => `${dow}#${period}`;
const label = (f: { dow: number; period: number }) =>
  `${DAY_LABELS[f.dow - 1]}${f.period}`;

/** 講師：いつも入れる曜日・時限。変えると運営に連絡が届く */
export function FixedCard({
  auth,
  fixed,
  onSaved,
}: {
  auth: TeacherAuth;
  fixed: TeacherFixed[];
  onSaved: () => void;
}) {
  const toast = useToast();
  const dialog = useDialog();
  const [edit, setEdit] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const adopted = new Set(
    fixed.filter((f) => f.adopted).map((f) => key(f.dow, f.period)),
  );

  function toggle(k: string) {
    setEdit((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  async function save() {
    if (!edit) return;
    const slots = [...edit].map((k) => {
      const [dow, period] = k.split("#").map(Number);
      return { dow, period };
    });
    const same =
      slots.length === fixed.length &&
      fixed.every((f) => edit.has(key(f.dow, f.period)));
    if (same) {
      setEdit(null);
      return;
    }
    if (
      !(await dialog.confirm(
        "固定で入れる曜日・時限を変更します。\n変更は運営に伝わります。",
        { ok: "変更する" },
      ))
    )
      return;
    setBusy(true);
    try {
      await api.setMyFixed(auth, slots);
      toast("変更して、運営に伝えました");
      setEdit(null);
      onSaved();
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card fixed-card">
      <div className="sec-head">
        <h2>固定で入れる曜日・時限</h2>
        {!edit && (
          <button
            className="btn small"
            onClick={() =>
              setEdit(new Set(fixed.map((f) => key(f.dow, f.period))))
            }
          >
            {fixed.length ? "変更する" : "登録する"}
          </button>
        )}
      </div>

      {!edit ? (
        fixed.length === 0 ? (
          <p className="muted small">まだ登録していません</p>
        ) : (
          <div className="fx-chips">
            {fixed.map((f) => (
              <span
                key={key(f.dow, f.period)}
                className={`fx-chip${f.adopted ? " on" : ""}`}
              >
                {label(f)}
                <small>{f.adopted ? "毎週入る" : "運営の確認待ち"}</small>
              </span>
            ))}
          </div>
        )
      ) : (
        <>
          <div className="fx-edit">
          <table className="fx-grid">
            <thead>
              <tr>
                <th />
                {DAY_LABELS.map((d) => (
                  <th key={d}>{d}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERIODS.map((p) => (
                <tr key={p.no}>
                  <th>
                    {p.no}限<span>{p.start}〜</span>
                  </th>
                  {DAY_LABELS.map((_, i) => {
                    const k = key(i + 1, p.no);
                    const on = edit.has(k);
                    return (
                      <td key={k}>
                        <button
                          className={`fx-cell${on ? " on" : ""}${on && adopted.has(k) ? " adopted" : ""}`}
                          onClick={() => toggle(k)}
                          aria-pressed={on}
                          aria-label={`${DAY_LABELS[i]}曜 ${p.no}限`}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="fx-legend">
            <li><i className="fx-cell on adopted" />採用済み<small>毎週シフトに入ります</small></li>
            <li><i className="fx-cell on" />確認待ち<small>運営が採用すると入ります</small></li>
            <li><i className="fx-cell" />入れない</li>
          </ul>
          </div>
          <div className="fx-foot">
            <button
              className="btn"
              disabled={busy}
              onClick={() => setEdit(null)}
            >
              やめる
            </button>
            <button className="btn primary" disabled={busy} onClick={save}>
              {busy ? "保存中…" : "保存する"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
