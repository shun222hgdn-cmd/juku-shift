import { Fragment, useState } from "react";
import { api, type Teacher } from "../api";
import { ErrorBox, Loading, useLoad, useToast } from "../components/ui";
import { addDays, formatMD, todayJST, type ISODate } from "../lib/dates";

const monthStart = (d: ISODate) => `${d.slice(0, 7)}-01`;
function monthEnd(start: ISODate): ISODate {
  const [y, m] = start.split("-").map(Number);
  return `${start.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}
function shiftMonth(start: ISODate, n: number): ISODate {
  const [y, m] = start.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/** 運営：講師ごとの月の勤怠（講師が記録したコマ数と、シフト上のコマ数） */
export function AttendanceAdmin({ teachers }: { teachers: Teacher[] }) {
  const toast = useToast();
  const today = todayJST();
  const [month, setMonth] = useState(monthStart(addDays(today, -1)));
  const [open, setOpen] = useState<string | null>(null);
  const end = monthEnd(month);
  const { data, error, reload } = useLoad(
    () => api.attendanceAdmin(month, end),
    [month],
  );

  if (error) return <ErrorBox message={error} onRetry={reload} />;
  const [y, m] = month.split("-").map(Number);
  const head = (
    <div className="sec-head">
      <div className="row">
        <button
          className="btn small"
          onClick={() => setMonth(shiftMonth(month, -1))}
          aria-label="前の月"
        >
          ◀
        </button>
        <h2>
          {y}年{m}月の勤怠
        </h2>
        <button
          className="btn small"
          onClick={() => setMonth(shiftMonth(month, 1))}
          disabled={month >= monthStart(today)}
          aria-label="次の月"
        >
          ▶
        </button>
      </div>
      {data && (
        <button className="btn small" onClick={copy}>
          CSVをコピー
        </button>
      )}
    </div>
  );
  if (!data)
    return (
      <section className="card">
        {head}
        <Loading />
      </section>
    );

  const rec = new Map<string, Map<ISODate, number>>();
  const sh = new Map<string, Map<ISODate, number>>();
  for (const r of data.records)
    (
      rec.get(r.teacher_id!) ??
      rec.set(r.teacher_id!, new Map()).get(r.teacher_id!)!
    ).set(r.date, r.koma);
  // 今日以降のシフトはまだ確認しない
  for (const s of data.shifts)
    if (s.date < today)
      (
        sh.get(s.teacher_id!) ??
        sh.set(s.teacher_id!, new Map()).get(s.teacher_id!)!
      ).set(s.date, s.count);

  const rows = teachers
    .filter((t) => t.active || rec.has(t.id) || sh.has(t.id))
    .map((t) => {
      const r = rec.get(t.id) ?? new Map<ISODate, number>();
      const s = sh.get(t.id) ?? new Map<ISODate, number>();
      const dates = [...new Set([...r.keys(), ...s.keys()])].sort();
      const days = dates.map((d) => ({ d, rec: r.get(d), sh: s.get(d) ?? 0 }));
      return {
        t,
        days,
        workDays: [...r.values()].filter((k) => k > 0).length,
        koma: [...r.values()].reduce((a, b) => a + b, 0),
        shift: [...s.values()].reduce((a, b) => a + b, 0),
        todo: days.filter((x) => x.rec == null && x.sh > 0).length,
        diff: days.filter((x) => x.rec != null && x.rec !== x.sh).length,
      };
    })
    .filter((x) => x.days.length > 0);

  function copy() {
    const lines = [["講師", "日付", "記録コマ", "シフトコマ"].join(",")];
    for (const x of rows)
      for (const d of x.days)
        lines.push([x.t.name, d.d, d.rec ?? "", d.sh].join(","));
    navigator.clipboard.writeText(lines.join("\n")).then(
      () => toast("CSVをコピーしました"),
      () => toast("コピーできませんでした", true),
    );
  }

  const total = rows.reduce((a, x) => a + x.koma, 0);
  return (
    <section className="card">
      {head}
      {rows.length === 0 ? (
        <p className="empty">この月の記録はまだありません</p>
      ) : (
        <table className="list att-admin">
          <thead>
            <tr>
              <th>講師</th>
              <th className="num">出勤日</th>
              <th className="num">記録コマ</th>
              <th className="num">シフト</th>
              <th>確認</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <Fragment key={x.t.id}>
                <tr
                  className="att-row"
                  onClick={() => setOpen(open === x.t.id ? null : x.t.id)}
                >
                  <td>
                    <b>{x.t.name}</b>
                  </td>
                  <td className="num">{x.workDays}</td>
                  <td className="num">
                    <b>{x.koma}</b>
                  </td>
                  <td className="num">{x.shift}</td>
                  <td>
                    {x.todo > 0 && (
                      <span className="att-tag todo">未記録 {x.todo}</span>
                    )}
                    {x.diff > 0 && (
                      <span className="att-tag diff">
                        シフトと違う {x.diff}
                      </span>
                    )}
                    {x.todo === 0 && x.diff === 0 && (
                      <span className="att-tag ok">OK</span>
                    )}
                  </td>
                </tr>
                {open === x.t.id && (
                  <tr className="att-detail">
                    <td colSpan={5}>
                      <div className="att-days">
                        {x.days.map((d) => (
                          <span
                            key={d.d}
                            className={
                              d.rec == null
                                ? "todo"
                                : d.rec !== d.sh
                                  ? "diff"
                                  : ""
                            }
                          >
                            {formatMD(d.d)} <b>{d.rec ?? "－"}</b>
                            {d.rec !== d.sh && <small>（シフト{d.sh}）</small>}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>合計</td>
              <td />
              <td className="num">
                <b>{total}</b>
              </td>
              <td className="num">{rows.reduce((a, x) => a + x.shift, 0)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
