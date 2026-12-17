"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { format, parseISO, startOfMonth, startOfWeek, subDays, subMonths, endOfMonth, subWeeks, endOfWeek } from "date-fns";
import {
  FiActivity,
  FiAlertTriangle,
  FiBarChart2,
  FiCheckCircle,
  FiClock,
  FiCpu,
  FiDownload,
  FiFileText,
  FiHelpCircle,
  FiInbox,
  FiRefreshCw,
  FiShield,
  FiTag,
  FiTrendingDown,
  FiTrendingUp,
  FiUsers,
  FiZap,
} from "react-icons/fi";
import { toast } from "sonner";

import api from "@/lib/axios";
import { noFutureDate } from "@/components/tickets/DateRangePanel";
import { apiErrorMessage } from "@/lib/apiError";

// ---------------------------------------------------------------------------
// Types (GET /reports/)
// ---------------------------------------------------------------------------
type Metrics = {
  total: number;
  open: number;
  resolved: number;
  escalated: number;
  escalated_open: number;
  // Who open tickets wait on right now; null for a period that has ended,
  // as it cannot be known for a past moment.
  awaiting_reply: number | null;
  awaiting_agent: number | null;
  awaiting_super_agent: number | null;
  awaiting_customer: number | null;
  // Who resolved the resolved tickets (agent, super_agent, admin, ai, ai_idle, auto); sums to resolved.
  resolved_by?: Record<string, number>;
  // Who has each open ticket now (agent, super_agent, customer, unassigned, ai); sums to open. Null for a past period.
  open_with?: Record<string, number> | null;
  // Resolved tickets closed automatically (left out of time to resolve).
  auto_closed?: number;
  ai_only: number;
  resolution_rate: number | null;
  escalation_rate: number | null;
  ai_only_rate: number | null;
  avg_resolution_seconds: number | null;
  median_resolution_seconds: number | null;
  avg_staff_first_response_seconds: number | null;
  avg_ai_first_response_seconds: number | null;
  sla: { on_track: number; overdue: number; met: number; missed: number; compliance: number | null };
};
type Change = Partial<Record<"total" | "resolved" | "escalated" | "avg_resolution_seconds" | "avg_staff_first_response_seconds", number | null>>;
type Report = {
  summary: { current: Metrics; previous: Metrics | null; change: Change | null; period?: { from: string; to: string } };
  by_category: { id: string | null; title: string; total: number; open: number; resolved: number; escalated: number; overdue: number; sla_compliance: number | null; resolution_rate: number | null; avg_resolution_seconds: number | null }[];
  by_source: { id: string; title: string; total: number; open: number; resolved: number; escalated: number; resolution_rate: number | null; avg_resolution_seconds: number | null }[];
  by_staff: {
    id: string; name: string; role: string; assigned: number; assigned_in_period: number; open: number; resolved: number;
    // Their tickets someone else, the AI or the automatic follow-up closed:
    // open + resolved + resolved_by_others = assigned.
    resolved_by_others: number;
    resolution_rate: number | null; replied: number; avg_resolution_seconds: number | null;
    avg_first_response_seconds: number | null; median_first_response_seconds: number | null;
  }[];
  busiest: { by_weekday: { day: string; count: number }[]; by_hour: { hour: number; count: number }[]; peak_day: string | null; peak_hour: number | null };
  top_questions: { question: string; count: number; tickets: number; top_category: string | null }[];
};
type Option = { id: string; title: string };
type StaffOption = { id: string; name: string; role: string };

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const iso = (d: Date) => format(d, "yyyy-MM-dd");
const nice = (v: string) => format(parseISO(v), "d MMM yyyy");

function periods() {
  const today = new Date();
  const lastWeek = subWeeks(today, 1);
  const lastMonth = subMonths(today, 1);
  return [
    { id: "today", label: "Today", from: iso(today), to: iso(today) },
    { id: "7", label: "Last 7 days", from: iso(subDays(today, 6)), to: iso(today) },
    { id: "week", label: "This week", from: iso(startOfWeek(today, { weekStartsOn: 1 })), to: iso(today) },
    { id: "lastweek", label: "Last week", from: iso(startOfWeek(lastWeek, { weekStartsOn: 1 })), to: iso(endOfWeek(lastWeek, { weekStartsOn: 1 })) },
    { id: "30", label: "Last 30 days", from: iso(subDays(today, 29)), to: iso(today) },
    { id: "month", label: "This month", from: iso(startOfMonth(today)), to: iso(today) },
    { id: "lastmonth", label: "Last month", from: iso(startOfMonth(lastMonth)), to: iso(endOfMonth(lastMonth)) },
    { id: "90", label: "Last 90 days", from: iso(subDays(today, 89)), to: iso(today) },
  ];
}

function duration(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined) return "—";
  if (seconds < 60) return `${seconds}s`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v}%`);
const hourLabel = (h: number) => `${String(h).padStart(2, "0")}:00`;

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------
function Section({ icon, title, hint, action, children }: { icon: React.ReactNode; title: string; hint?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
            <span className="text-blue-600" aria-hidden>{icon}</span> {title}
          </h2>
          {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function Delta({ value, goodWhenDown = false }: { value: number | null | undefined; goodWhenDown?: boolean }) {
  if (value === null || value === undefined) return null;
  if (value === 0) return <span className="text-xs text-muted">no change</span>;
  const up = value > 0;
  const good = goodWhenDown ? !up : up;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${good ? "text-emerald-600" : "text-rose-600"}`}>
      {up ? <FiTrendingUp aria-hidden /> : <FiTrendingDown aria-hidden />}
      {up ? "+" : ""}
      {value}%
    </span>
  );
}

function Kpi({ icon, label, value, sub, delta }: { icon: React.ReactNode; label: string; value: React.ReactNode; sub?: React.ReactNode; delta?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted">{label}</p>
        <span className="text-slate-400" aria-hidden>{icon}</span>
      </div>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">{value}</p>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
        {sub}
        {delta}
      </div>
    </div>
  );
}

function ExportButton({ kind, label = "CSV", onExport, busy }: { kind: string; label?: string; onExport: (kind: string) => void; busy: string | null }) {
  return (
    <button
      type="button"
      onClick={() => onExport(kind)}
      disabled={busy !== null}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-surface-muted disabled:opacity-50"
    >
      {busy === kind ? <FiRefreshCw className="h-3.5 w-3.5 animate-spin" /> : <FiDownload className="h-3.5 w-3.5" />} {label}
    </button>
  );
}

function HBar({ value, max, tone = "bg-blue-500" }: { value: number; max: number; tone?: string }) {
  return (
    <span className="block h-2 w-full overflow-hidden rounded-full bg-surface-muted">
      <span className={`block h-full rounded-full ${tone}`} style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
    </span>
  );
}

/** The plain-language summary at the top: the numbers that matter, in a sentence or five. */
function Narrative({ report, from, to, activity, past }: { report: Report; from: string; to: string; activity: boolean; past: boolean }) {
  const m = report.summary.current;
  // A period that ended before today is described as it stood at its end.
  const isAre = (n: number) => (past ? (n === 1 ? "was" : "were") : n === 1 ? "is" : "are");
  const atEnd = past ? " at the end of the period" : " now";
  const ch = report.summary.change;
  const topCat = report.by_category.find((c) => c.total > 0);
  const topQ = report.top_questions[0];
  const span =
    from && to
      ? from === to
        ? `On ${nice(from)}`
        : `Between ${nice(from)} and ${nice(to)}`
      : from
      ? `Since ${nice(from)}`
      : "Over all time";
  const trendWord = (v: number | null | undefined) =>
    v === null || v === undefined ? "" : v === 0 ? ", the same as the previous period" : `, ${v > 0 ? "up" : "down"} ${Math.abs(v)}% on the previous period`;

  if (!m.total) return <p className="text-sm text-muted">{span}, no tickets matched these filters.</p>;
  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-foreground">
      <p>
        {activity ? (
          <>
            {span}, <strong>{m.total}</strong> ticket{m.total === 1 ? " was" : "s were"} worked on (opened, answered, assigned, escalated or resolved)
          </>
        ) : (
          <>
            {span}, trainees opened <strong>{m.total}</strong> ticket{m.total === 1 ? "" : "s"}
          </>
        )}
        {trendWord(ch?.total)}. <strong>{m.resolved}</strong> {m.resolved === 1 ? "was" : "were"} resolved ({pct(m.resolution_rate)}), <strong>{m.open}</strong>{" "}
        {isAre(m.open)} still open{past ? atEnd : ""} and <strong>{m.escalated}</strong> {m.escalated === 1 ? "was" : "were"} escalated to a super agent.
      </p>
      <p>
        The AI handled <strong>{m.ai_only}</strong> on its own ({pct(m.ai_only_rate)}). Staff first replied after{" "}
        <strong>{duration(m.avg_staff_first_response_seconds)}</strong> on average, and tickets took <strong>{duration(m.avg_resolution_seconds)}</strong> to resolve
        (median {duration(m.median_resolution_seconds)}).
        {m.sla.compliance !== null && (
          <>
            {" "}
            <strong>{pct(m.sla.compliance)}</strong> of resolved tickets that reached staff met their SLA
            {m.sla.overdue > 0 ? ", and" : "."}
          </>
        )}
        {m.sla.overdue > 0 && (
          <>
            {" "}
            <strong className="text-rose-600">{m.sla.overdue}</strong> open {isAre(m.sla.overdue)} overdue{atEnd}.
          </>
        )}
      </p>
      <p>
        {topCat && (
          <>
            Most enquiries were about <strong>{topCat.title}</strong> ({topCat.total}).{" "}
          </>
        )}
        {report.busiest.peak_day && (
          <>
            The busiest day was <strong>{report.busiest.peak_day}</strong>
            {report.busiest.peak_hour !== null && (
              <>
                {" "}
                and the busiest hour <strong>{hourLabel(report.busiest.peak_hour)}</strong>
              </>
            )}
            .{" "}
          </>
        )}
        {topQ && (
          <>
            The most asked question was &ldquo;{topQ.question}&rdquo; ({topQ.count} time{topQ.count === 1 ? "" : "s"}).
          </>
        )}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
/** "3 by agents · 1 by super agents · 5 by the AI · 2 closed automatically", leaving out the zeros. */
function resolvedBy(m: { resolved_by?: Record<string, number> }) {
  const by = m.resolved_by;
  if (!by) return "";
  const parts: [string, string][] = [
    ["agent", "by agents"], ["super_agent", "by super agents"], ["admin", "by admins"],
    ["ai", "solved by the AI (trainee confirmed)"], ["ai_idle", "AI chats closed after going quiet"],
    ["auto", "closed after the trainee stopped replying"],
  ];
  return parts.filter(([k]) => by[k]).map(([k, words]) => `${by[k]} ${words}`).join(" · ");
}

/** "now: 3 with an agent · 1 with a super agent · 2 waiting on the trainee · …", adding up to the open total. */
function openWith(w: Record<string, number>) {
  const parts: [string, string][] = [
    ["agent", "with an agent"], ["super_agent", "with a super agent"], ["customer", "waiting on the trainee"],
    ["unassigned", "waiting to be assigned"], ["ai", "still with the AI"],
  ];
  return "now: " + parts.map(([k, words]) => `${w[k] ?? 0} ${words}`).join(" · ");
}

const STATES = [
  { id: "", label: "All statuses" },
  { id: "pending", label: "Pending" },
  { id: "escalated", label: "Escalated" },
  { id: "awaiting_agent", label: "Waiting on agent (now)" },
  { id: "awaiting_super_agent", label: "Waiting on super agent (now)" },
  { id: "awaiting_customer", label: "Waiting on trainee (now)" },
  { id: "resolved", label: "Resolved" },
];

/** Admin Reports: a filterable summary of the help desk's tickets, with CSV exports. */
export default function ReportsPage() {
  const presetList = useMemo(() => periods(), []);
  const todayIso = presetList[0].to;   // "Today" preset: no date after it can be chosen
  // Opens on all time, as the Analytics page does.
  const [period, setPeriod] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  // Same default as the Tickets and Analytics pages, so the same period gives
  // the same count everywhere: any activity (opened, answered, assigned,
  // escalated or resolved) in the dates. "Date created" is the other choice.
  const [dateField, setDateField] = useState<"created" | "activity">("activity");
  const [category, setCategory] = useState("");
  const [state, setState] = useState("");
  const [staff, setStaff] = useState("");
  const [source, setSource] = useState("");

  const [categories, setCategories] = useState<Option[]>([]);
  const [people, setPeople] = useState<StaffOption[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const requestId = useRef(0);

  const params = useMemo(() => {
    const p: Record<string, string> = {};
    if (from) p.from = from;
    if (to) p.to = to;
    p.date_field = dateField;
    if (category) p.category = category;
    if (state) p.state = state;
    if (staff) p.staff = staff;
    if (source) p.source = source;
    return p;
  }, [from, to, dateField, category, state, staff, source]);

  useEffect(() => {
    api.get("/get-all-category/").then((r) => setCategories(Array.isArray(r?.data) ? r.data : [])).catch(() => {});
    api
      .get("/staff/overview/")
      .then((r) => setPeople(Array.isArray(r?.data?.staff) ? r.data.staff : []))
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.get("/reports/", { params });
      if (id === requestId.current) setReport(res.data);
    } catch (err) {
      if (id === requestId.current) setError(apiErrorMessage(err, "Couldn't build the report."));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [params]);

  useEffect(() => {
    load();
  }, [load]);

  function pickPeriod(id: string) {
    setPeriod(id);
    const p = presetList.find((x) => x.id === id);
    if (p) {
      setFrom(p.from);
      setTo(p.to);
    } else if (id === "all") {
      setFrom("");
      setTo("");
    }
  }

  async function exportCsv(kind: string) {
    setExporting(kind);
    try {
      const res = await api.get("/reports/export/", { params: { ...params, kind }, responseType: "blob" });
      const disposition = String(res.headers?.["content-disposition"] ?? "");
      // Without the server's name, name it by what it is: the summary and
      // tickets exports are Excel workbooks, the rest CSV.
      const type = String(res.data?.type ?? res.headers?.["content-type"] ?? "");
      const ext = type.includes("spreadsheetml") ? "xlsx" : "csv";
      const span = from && to ? (from === to ? `-${from}` : `-${from}-to-${to}`) : "-all-time";
      const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `tvet-${kind}${span}.${ext}`;
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${name}`);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Couldn't export that."));
    } finally {
      setExporting(null);
    }
  }

  const m = report?.summary.current;
  // Figures for a period that ended before today are as they stood at its end.
  const pastPeriod = Boolean(to && to < todayIso);
  const ch = report?.summary.change ?? null;
  const prevLabel = report?.summary.period ? `vs ${nice(report.summary.period.from)} – ${nice(report.summary.period.to)}` : null;
  const catMax = Math.max(1, ...(report?.by_category ?? []).map((c) => c.total));
  const dayMax = Math.max(1, ...(report?.busiest.by_weekday ?? []).map((d) => d.count));
  const hourMax = Math.max(1, ...(report?.busiest.by_hour ?? []).map((d) => d.count));
  const qMax = Math.max(1, ...(report?.top_questions ?? []).map((q) => q.count));
  const control = "rounded-xl border border-border bg-card px-2.5 py-2 text-sm text-foreground focus:border-blue-300 focus:outline-none focus:ring-2 focus:ring-blue-100";

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-600">Insights</p>
          <h1 className="mt-1 inline-flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            <FiBarChart2 className="h-7 w-7 text-blue-600" aria-hidden /> Reports
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">What trainees asked, how fast it was handled, and where the pressure is. Every figure follows the filters, and every section exports.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium text-foreground shadow-sm hover:bg-surface-muted disabled:opacity-60"
          >
            <FiRefreshCw className={loading ? "animate-spin" : ""} /> Refresh
          </button>
          <button
            type="button"
            onClick={() => exportCsv("summary")}
            disabled={exporting !== null || !report}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-60"
          >
            <FiDownload /> Export summary
          </button>
          <button
            type="button"
            onClick={() => exportCsv("tickets")}
            disabled={exporting !== null || !report}
            className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-700 shadow-sm hover:bg-blue-100 disabled:opacity-60 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300"
          >
            <FiFileText /> Export tickets
          </button>
        </div>
      </div>

      {/* Filters */}
      <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
        <div className="flex gap-1.5 overflow-x-auto pb-2 [scrollbar-width:thin]" role="radiogroup" aria-label="Period">
          {[...presetList, { id: "all", label: "All time" }, { id: "custom", label: "Custom" }].map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={period === p.id}
              onClick={() => pickPeriod(p.id)}
              className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                period === p.id ? "border-blue-600 bg-blue-600 text-white" : "border-border bg-card text-foreground hover:border-blue-200"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">From</span>
            <input type="date" value={from} max={to || todayIso} onChange={(e) => { setFrom(noFutureDate(e.target.value, to || undefined)); setPeriod("custom"); }} className={`${control} w-full`} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">To</span>
            <input type="date" value={to} min={from || undefined} max={todayIso} onChange={(e) => { setTo(noFutureDate(e.target.value)); setPeriod("custom"); }} className={`${control} w-full`} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Dates apply to</span>
            <select value={dateField} onChange={(e) => setDateField(e.target.value as "created" | "activity")} className={`${control} w-full`}>
              <option value="activity">Any activity</option>
              <option value="created">Date created</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Category</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={`${control} w-full`}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">From</span>
            <select value={source} onChange={(e) => setSource(e.target.value)} className={`${control} w-full`}>
              <option value="">Trainees and centres</option>
              <option value="trainee">Trainees</option>
              <option value="centre">Training centres</option>
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Status</span>
            <select value={state} onChange={(e) => setState(e.target.value)} className={`${control} w-full`}>
              {STATES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-muted">Handled by</span>
            <select value={staff} onChange={(e) => setStaff(e.target.value)} className={`${control} w-full`}>
              <option value="">Anyone</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.role === "super_agent" ? "(super agent)" : ""}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          <span>{error}</span>
          <button type="button" onClick={load} className="rounded-full border border-red-300 px-3 py-1 text-xs font-semibold">
            Try again
          </button>
        </div>
      ) : !report || !m ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-surface-muted" />
          ))}
        </div>
      ) : (
        <div className={`space-y-6 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {/* Written summary */}
          <Section icon={<FiFileText />} title={period === "today" ? "Today's summary" : period === "7" || period === "week" || period === "lastweek" ? "Weekly summary" : "Summary"} hint={prevLabel ?? undefined} action={<ExportButton kind="summary" onExport={exportCsv} busy={exporting} />}>
            <Narrative report={report} from={from} to={to} activity={dateField === "activity" && Boolean(from || to)} past={pastPeriod} />
          </Section>

          {/* Headline figures */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi icon={<FiInbox />} label="Tickets" value={m.total} sub={prevLabel ? "vs previous" : undefined} delta={<Delta value={ch?.total} />} />
            <Kpi icon={<FiCheckCircle />} label="Resolved" value={m.resolved} sub={resolvedBy(m) || `${pct(m.resolution_rate)} of tickets`} delta={<Delta value={ch?.resolved} />} />
            <Kpi icon={<FiActivity />} label={pastPeriod ? "Open at period end" : "Still open"} value={m.open} sub={m.open_with ? openWith(m.open_with) : m.awaiting_agent == null ? "as it stood when the period ended" : `now: ${m.awaiting_agent} on agent · ${m.awaiting_super_agent} on super agent · ${m.awaiting_customer} on trainee`} />
            <Kpi icon={<FiAlertTriangle />} label="Escalated" value={m.escalated} sub={`${pct(m.escalation_rate)} · ${m.escalated_open} open · ${m.escalated - m.escalated_open} resolved (part of the totals)`} delta={<Delta value={ch?.escalated} goodWhenDown />} />
            <Kpi icon={<FiCpu />} label="Handled by AI alone" value={m.ai_only} sub={`${pct(m.ai_only_rate)} of tickets`} />
            <Kpi icon={<FiZap />} label="First staff reply" value={duration(m.avg_staff_first_response_seconds)} sub="average" delta={<Delta value={ch?.avg_staff_first_response_seconds} goodWhenDown />} />
            <Kpi icon={<FiClock />} label="Time to resolve" value={duration(m.avg_resolution_seconds)} sub={`median ${duration(m.median_resolution_seconds)}${m.auto_closed ? ` · leaves out ${m.auto_closed} closed automatically` : ""}`} delta={<Delta value={ch?.avg_resolution_seconds} goodWhenDown />} />
            <Kpi icon={<FiShield />} label="SLA met" value={pct(m.sla.compliance)} sub={`${m.sla.met} met · ${m.sla.missed} missed · only tickets that reached staff`} />
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            {/* Categories */}
            <Section icon={<FiTag />} title="By category" hint="Where enquiries come from" action={<ExportButton kind="categories" onExport={exportCsv} busy={exporting} />}>
              {report.by_category.length === 0 ? (
                <p className="text-sm text-muted">No tickets in this period.</p>
              ) : (
                <ul className="space-y-3">
                  {report.by_category.map((c) => (
                    <li key={c.id ?? c.title}>
                      <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate text-foreground" title={c.title}>{c.title}</span>
                        <span className="shrink-0 tabular-nums text-muted">
                          <strong className="text-foreground">{c.total}</strong> · {c.resolved} resolved
                          {c.overdue ? <span className="font-semibold text-rose-600"> · {c.overdue} overdue</span> : null}
                        </span>
                      </div>
                      <HBar value={c.total} max={catMax} />
                      <p className="mt-1 text-[11px] text-muted">
                        Resolution {pct(c.resolution_rate)} · SLA met {pct(c.sla_compliance)} · avg {duration(c.avg_resolution_seconds)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            {/* Who is asking */}
            <Section icon={<FiUsers />} title="Who is asking" hint="Trainees and training centres, from the widget's first step">
              {report.by_source.length === 0 ? (
                <p className="text-sm text-muted">No tickets in this period.</p>
              ) : (
                <ul className="space-y-3">
                  {report.by_source.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => setSource(source === s.id ? "" : s.id)}
                        className="block w-full text-left"
                        title={source === s.id ? "Show everyone" : `Only ${s.title.toLowerCase()}`}
                      >
                        <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
                          <span className={`min-w-0 truncate ${source === s.id ? "font-semibold text-blue-700" : "text-foreground"}`}>{s.title}</span>
                          <span className="shrink-0 tabular-nums text-muted">
                            <strong className="text-foreground">{s.total}</strong> · {s.resolved} resolved · {s.escalated} escalated
                          </span>
                        </div>
                        <HBar value={s.total} max={Math.max(1, ...report.by_source.map((x) => x.total))} tone={s.id === "centre" ? "bg-violet-500" : s.id === "trainee" ? "bg-sky-500" : "bg-slate-400"} />
                        <p className="mt-1 text-[11px] text-muted">
                          Resolution {pct(s.resolution_rate)} · avg {duration(s.avg_resolution_seconds)}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            {/* SLA */}
            <Section icon={<FiShield />} title="SLA" hint="Resolved tickets against their deadline, and where open ones stand">
              {(() => {
                const parts = [
                  { label: "Met", v: m.sla.met, tone: "bg-emerald-500" },
                  { label: "Missed", v: m.sla.missed, tone: "bg-rose-400" },
                  { label: "On track", v: m.sla.on_track, tone: "bg-blue-500" },
                  { label: "Overdue", v: m.sla.overdue, tone: "bg-rose-600" },
                ];
                const sum = parts.reduce((a, p) => a + p.v, 0);
                return sum === 0 ? (
                  <p className="text-sm text-muted">No tickets with a category in this period.</p>
                ) : (
                  <div>
                    <div className="flex h-3 overflow-hidden rounded-full bg-surface-muted">
                      {parts.map((p) => (p.v ? <span key={p.label} className={p.tone} style={{ width: `${(p.v / sum) * 100}%` }} title={`${p.label}: ${p.v}`} /> : null))}
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                      {parts.map((p) => (
                        <div key={p.label}>
                          <dt className="inline-flex items-center gap-1.5 text-xs text-muted">
                            <i className={`h-2 w-2 rounded-full ${p.tone}`} /> {p.label}
                          </dt>
                          <dd className="text-lg font-semibold tabular-nums text-foreground">{p.v}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                );
              })()}
            </Section>
          </div>

          {/* Busiest times */}
          <Section icon={<FiClock />} title="Busiest times" hint="When tickets are opened, to plan cover">
            <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">By day</p>
                <ul className="space-y-1.5">
                  {report.busiest.by_weekday.map((d) => (
                    <li key={d.day} className="grid grid-cols-[2.5rem_1fr_2rem] items-center gap-2 text-sm">
                      <span className="text-muted">{d.day}</span>
                      <HBar value={d.count} max={dayMax} tone={d.day === report.busiest.peak_day ? "bg-blue-600" : "bg-blue-300"} />
                      <span className="text-right tabular-nums text-foreground">{d.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">By hour</p>
                <div className="grid grid-cols-12 gap-1">
                  {report.busiest.by_hour.map((h) => (
                    <div
                      key={h.hour}
                      title={`${hourLabel(h.hour)}: ${h.count}`}
                      className="flex aspect-square items-center justify-center rounded-md text-[10px] font-medium"
                      style={{
                        backgroundColor: h.count ? `rgba(37, 99, 235, ${0.12 + (h.count / hourMax) * 0.78})` : undefined,
                        color: h.count / hourMax > 0.5 ? "white" : undefined,
                      }}
                    >
                      <span className={h.count ? "" : "text-muted"}>{h.hour}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted">Darker is busier. Hours are in the help desk&apos;s time zone.</p>
              </div>
            </div>
          </Section>

          {/* Questions */}
          <Section icon={<FiHelpCircle />} title="Top questions" hint="What trainees asked most, in their words" action={<ExportButton kind="questions" onExport={exportCsv} busy={exporting} />}>
            {report.top_questions.length === 0 ? (
              <p className="text-sm text-muted">No questions in this period.</p>
            ) : (
              <ol className="space-y-3">
                {report.top_questions.map((q, i) => (
                  <li key={q.question} className="grid grid-cols-[1.5rem_1fr] gap-2">
                    <span className="pt-0.5 text-xs font-semibold tabular-nums text-muted">{i + 1}.</span>
                    <div className="min-w-0">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="min-w-0 break-words text-sm text-foreground">{q.question}</p>
                        <span className="shrink-0 text-sm font-semibold tabular-nums text-foreground">{q.count}</span>
                      </div>
                      <div className="mt-1">
                        <HBar value={q.count} max={qMax} tone="bg-violet-400" />
                      </div>
                      <p className="mt-1 text-[11px] text-muted">
                        {q.tickets} ticket{q.tickets === 1 ? "" : "s"}
                        {q.top_category ? ` · mostly ${q.top_category}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Section>

          {/* Agents and super agents */}
          <Section icon={<FiUsers />} title="Agents" hint="Agents: tickets assigned to them. Super agents: tickets escalated into their categories." action={<ExportButton kind="staff" onExport={exportCsv} busy={exporting} />}>
            {report.by_staff.length === 0 ? (
              <p className="text-sm text-muted">No tickets reached agents or super agents in this period.</p>
            ) : (
              <>
                <div className="-mx-4 overflow-x-auto px-4">
                  <table className="w-full min-w-[50rem] text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-xs font-medium uppercase tracking-wide text-muted">
                        <th className="py-2 pr-3">Person</th>
                        <th className="px-3 py-2 text-right">Tickets</th>
                        <th className="px-3 py-2 text-right">Reached them</th>
                        <th className="px-3 py-2 text-right">Open</th>
                        <th className="px-3 py-2 text-right">Resolved</th>
                        <th className="px-3 py-2 text-right">By others</th>
                        <th className="px-3 py-2 text-right">First reply</th>
                        <th className="py-2 pl-3 text-right">Time to resolve</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {report.by_staff.map((s) => (
                        <tr key={`${s.role}-${s.id}`}>
                          <td className="py-2 pr-3">
                            <p className="font-medium text-foreground">{s.name}</p>
                            <p className="text-xs capitalize text-muted">{s.role.replace("_", " ") || "—"}</p>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-foreground">{s.assigned}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-foreground">{s.assigned_in_period}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-foreground">{s.open}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-foreground">
                            {s.resolved} <span className="text-xs text-muted">({pct(s.resolution_rate)})</span>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-foreground">{s.resolved_by_others ?? 0}</td>
                          <td className="px-3 py-2 text-right tabular-nums text-foreground">
                            {duration(s.median_first_response_seconds)}
                            <span className="block text-[11px] text-muted">
                              avg {duration(s.avg_first_response_seconds)} · {s.replied} repl{s.replied === 1 ? "y" : "ies"}
                            </span>
                          </td>
                          <td className="py-2 pl-3 text-right tabular-nums text-foreground">{duration(s.avg_resolution_seconds)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-3 text-xs text-muted">
                  First reply: from when the ticket reached the person to their own first reply, for replies made in this period. The big figure is the
                  median (the typical reply); a few very late replies raise the average but not the median.
                </p>
              </>
            )}
          </Section>
        </div>
      )}
    </div>
  );
}
