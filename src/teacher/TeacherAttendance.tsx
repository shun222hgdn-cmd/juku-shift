import { useEffect, useState } from "react";
import { api, type TeacherAuth } from "../api";
import { ErrorBox, Loading, errorMessage, useToast } from "../components/ui";
import { addDays, formatMD, todayJST, type ISODate } from "../lib/dates";

const monthStart = (d: ISODate) => `${d.slice(0, 7)}-01`;
function monthEnd(start: ISODate): ISODate {
  const [y, m] = start.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${start.slice(0, 7)}-${String(last).padStart(2, "0")}`;
}
function shiftMonth(start: ISODate, n: number): ISODate {
  const [y, m] = start.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/** 講師：その日に担当したコマ数を記録する。シフトどおりなら「OK」を押すだけ */
export function TeacherAttendance({ auth }: { auth: TeacherAuth }) {
  const toast = useToast();
  const today = todayJST();
  const oldest = addDays(today, -62);
  const [month, setMonth] = useState(monthStart(today));
  const [records, setRecords] = useState<Map<ISODate, number> | null>(null);
  const [shifts, setShifts] = useState<Map<ISODate, number>>(new Map());
  const [extra, setExtra] = useState<ISODate[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const to = monthEnd(month) < today ? monthEnd(month) : today;

  async function load() {
    try {
      const d = await api.myAttendance(auth, month, to);
      setRecords(new Map(d.records.map((r) => [r.date, r.koma])));
      setShifts(new Map(d.shifts.map((s) => [s.date, s.count])));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  useEffect(() => {
    setRecords(null);
    setExtra([]);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, auth.token]);

  async function save(date: ISODate, koma: number | null) {
    setBusy(date);
    try {
      await api.setAttendance(auth, date, koma);
      setRecords((prev) => {
        const next = new Map(prev);
        if (koma == null) next.delete(date);
        else next.set(date, koma);
        return next;
      });
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      setBusy(null);
    }
  }

  async function saveAll(dates: ISODate[]) {
    setBusy("all");
    try {
      for (const d of dates)
        await api.setAttendance(auth, d, shifts.get(d) ?? 0);
      toast(`${dates.length}日分をシフトどおりに記録しました`);
      await load();
    } catch (e) {
      toast(errorMessage(e), true);
    } finally {
      setBusy(null);
    }
  }

  if (error && !records) return <ErrorBox message={error} onRetry={load} />;
  if (!records) return <Loading />;

  const days = [...new Set([...shifts.keys(), ...records.keys(), ...extra])]
    .filter((d) => d >= month && d <= to)
    .sort((a, b) => b.localeCompare(a));
  const pending = days.filter(
    (d) => !records.has(d) && (shifts.get(d) ?? 0) > 0 && d >= oldest,
  );
  const total = [...records.values()].reduce((a, b) => a + b, 0);
  const [y, m] = month.split("-").map(Number);

  return (
    <section className="card att">
      <div className="att-head">
        <button
          className="btn small"
          onClick={() => setMonth(shiftMonth(month, -1))}
          disabled={shiftMonth(month, -1) < monthStart(addDays(oldest, -31))}
          aria-label="前の月"
        >
          ◀
        </button>
        <h2>
          {y}年{m}月
        </h2>
        <button
          className="btn small"
          onClick={() => setMonth(shiftMonth(month, 1))}
          disabled={month >= monthStart(today)}
          aria-label="次の月"
        >
          ▶
        </button>
        <span className="grow" />
        <span className="att-sum">
          <b>{records.size}</b>日・<b>{total}</b>コマ
        </span>
      </div>

      {pending.length > 0 && (
        <button
          className="btn primary block att-all"
          disabled={!!busy}
          onClick={() => saveAll(pending)}
        >
          未記録の{pending.length}日をシフトどおりに記録
        </button>
      )}

      {days.length === 0 ? (
        <p className="empty">この月の担当はまだありません</p>
      ) : (
        <ul className="att-list">
          {days.map((d) => {
            const rec = records.get(d);
            const sh = shifts.get(d) ?? 0;
            const val = rec ?? sh;
            const locked = d < oldest;
            const dis = busy === d || busy === "all" || locked;
            return (
              <li
                key={d}
                className={rec == null ? "todo" : rec !== sh ? "diff" : "done"}
              >
                <div className="att-day">
                  <b>{formatMD(d)}</b>
                  {d === today && <span className="badge">今日</span>}
                  <small>シフト {sh}コマ</small>
                </div>
                <div className="att-step">
                  <button
                    className="btn small"
                    disabled={dis || val <= 0}
                    onClick={() => save(d, val - 1)}
                    aria-label="1コマ減らす"
                  >
                    −
                  </button>
                  <span className="att-n">
                    {val}
                    <small>コマ</small>
                  </span>
                  <button
                    className="btn small"
                    disabled={dis || val >= 12}
                    onClick={() => save(d, val + 1)}
                    aria-label="1コマ増やす"
                  >
                    ＋
                  </button>
                  {rec == null ? (
                    <button
                      className="btn small primary att-ok"
                      disabled={dis}
                      onClick={() => save(d, val)}
                    >
                      OK
                    </button>
                  ) : (
                    <span className="att-check" aria-label="記録済み">
                      ✓
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <label className="att-add">
        ＋ ほかの日を記録
        <input
          type="date"
          min={oldest > month ? oldest : month}
          max={to}
          value=""
          onChange={(e) => {
            const v = e.target.value;
            if (v) setExtra((xs) => [...new Set([...xs, v])]);
          }}
        />
      </label>
    </section>
  );
}
