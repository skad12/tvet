"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";
import { FiActivity, FiAlertTriangle, FiCheckCircle, FiEye, FiLink, FiRefreshCw, FiZap } from "react-icons/fi";
import { toast } from "sonner";

import api from "@/lib/axios";
import { apiErrorMessage } from "@/lib/apiError";

type Service = "cronitor" | "opik" | "convex";
type Field = { env: string; secret?: boolean; value?: string; fallback?: string; saved?: boolean };

const MASK = "••••••••••••••••••••";
type ServiceData = {
  enabled: boolean;
  missing: string[];
  last_ok_at: string | null;
  last_error: string;
  last_error_at: string | null;
  fields: Record<string, Field>;
};
type Data = { updated_at?: string; updated_by?: string; services: Record<Service, ServiceData> };

const SERVICES: {
  id: Service;
  name: string;
  icon: typeof FiZap;
  what: string;
  labels: Record<string, { label: string; help?: string; advanced?: boolean }>;
}[] = [
  {
    id: "cronitor",
    name: "Cronitor",
    icon: FiActivity,
    what: "Alerts you if the hourly reminders and auto-closing stop running.",
    labels: {
      cronitor_api_key: { label: "API key", help: "Found in Cronitor under Settings → API keys." },
      cronitor_monitor_key: { label: "Monitor name", advanced: true },
    },
  },
  {
    id: "opik",
    name: "Opik",
    icon: FiEye,
    what: "Keeps a record of every AI answer, so you can review its quality and cost.",
    labels: {
      opik_api_key: { label: "API key", help: "Found in your Comet account under API keys." },
      opik_workspace: { label: "Workspace", help: "Your Comet workspace name." },
      opik_project_name: { label: "Project name", advanced: true },
      opik_url: { label: "Server address", advanced: true },
    },
  },
  {
    id: "convex",
    name: "Convex",
    icon: FiZap,
    what: "Sends every chat message and ticket update to Convex as it happens.",
    labels: {
      convex_url: { label: "Deployment URL", help: "Found in Convex under Settings, e.g. https://happy-otter-123.convex.cloud" },
      convex_message_function: { label: "Message function", advanced: true },
      convex_event_function: { label: "Ticket update function", advanced: true },
      convex_auth_token: { label: "Access token", advanced: true },
    },
  },
];

const when = (iso: string | null) => (iso ? format(new Date(iso), "d MMM yyyy, HH:mm") : "");

function Status({ s }: { s: ServiceData }) {
  if (s.missing.length)
    return <p className="text-xs text-amber-700">Not connected yet: add the {s.missing.join(" and ")}.</p>;
  const errorIsLatest = s.last_error && (!s.last_ok_at || (s.last_error_at && s.last_error_at > s.last_ok_at));
  if (errorIsLatest)
    return (
      <p className="flex items-start gap-1.5 text-xs text-red-700">
        <FiAlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span title={s.last_error}>Couldn&apos;t connect ({when(s.last_error_at)}). Check the details.</span>
      </p>
    );
  if (s.last_ok_at)
    return (
      <p className="inline-flex items-center gap-1.5 text-xs text-emerald-700">
        <FiCheckCircle className="h-3.5 w-3.5" aria-hidden /> Connected · last used {when(s.last_ok_at)}
      </p>
    );
  return <p className="text-xs text-muted">Ready</p>;
}

function ServiceCard({ meta, data, onSaved }: { meta: (typeof SERVICES)[number]; data: ServiceData; onSaved: (d: Data) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"save" | null>(null);
  const Icon = meta.icon;
  const dirty = Object.keys(draft).length > 0;

  async function save(body: Record<string, unknown>) {
    setBusy("save");
    try {
      const res = await api.patch("/settings/integrations/", body);
      onSaved(res.data);
      setDraft({});
      toast.success(`${meta.name} saved`);
    } catch (err) {
      toast.error(apiErrorMessage(err, "Couldn't save that change."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="rounded-2xl border border-border bg-surface-muted/50 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-2 font-semibold text-foreground">
            <Icon className="h-4 w-4 text-blue-600" aria-hidden /> {meta.name}
          </p>
          <p className="mt-1 text-sm text-muted">{meta.what}</p>
          <div className="mt-2">
            <Status s={data} />
          </div>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {Object.entries(data.fields)
          .filter(([name]) => !meta.labels[name]?.advanced)
          .map(([name, f]) => {
          const label = meta.labels[name] ?? { label: name };
          const id = `int-${name}`;
          const editing = name in draft;
          const placeholder = f.secret ? "Paste here" : f.fallback || "";
          const shown = editing ? draft[name] : f.secret ? (f.saved ? MASK : "") : (f.value ?? "");
          return (
            <div key={name} className="min-w-0">
              <label htmlFor={id} className="mb-1 block text-xs font-medium text-foreground">
                {label.label}
              </label>
              <div className="flex gap-2">
                <input
                  id={id}
                  type={f.secret ? "password" : "text"}
                  autoComplete={f.secret ? "new-password" : "off"}
                  spellCheck={false}
                  value={shown}
                  placeholder={placeholder}
                  onFocus={() => {
                    if (f.secret && f.saved && !editing) setDraft((d) => ({ ...d, [name]: "" }));
                  }}
                  onBlur={() => {
                    if (f.secret && f.saved && draft[name] === "")
                      setDraft(({ [name]: _, ...rest }) => rest);
                  }}
                  onChange={(e) => setDraft((d) => ({ ...d, [name]: e.target.value }))}
                  className="w-full min-w-0 rounded-lg border border-border bg-card px-3 py-2 font-mono text-sm text-foreground placeholder:font-sans placeholder:text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              {f.secret && f.saved && !editing ? (
                <p className="mt-1 text-xs text-emerald-700">Saved. Click the field to replace it.</p>
              ) : (
                label.help && <p className="mt-1 text-xs text-muted">{label.help}</p>
              )}
              {label.advanced && <p className="mt-1 text-xs text-muted">Leave empty to use the default.</p>}
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() =>
            save(Object.fromEntries(Object.entries(draft).filter(([k, v]) => !(v === "" && data.fields[k]?.saved))))
          }
          disabled={!dirty || busy !== null}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {busy === "save" && <FiRefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />} Save
        </button>
        {dirty && (
          <button type="button" onClick={() => setDraft({})} className="text-sm text-muted underline">
            Cancel
          </button>
        )}
      </div>
    </li>
  );
}

export default function IntegrationSettings() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    api
      .get("/settings/integrations/")
      .then((r) => setData(r.data))
      .catch((err) => setError(apiErrorMessage(err, "Couldn't load the integrations.")));
  };
  useEffect(load, []);

  return (
    <div className="space-y-5">
      <div>
        <h3 className="inline-flex items-center gap-2 text-lg font-semibold text-foreground">
          <FiLink className="text-blue-600" aria-hidden /> Integrations
        </h3>
        <p className="text-sm text-muted">Connect outside services to the help desk. Keys are stored securely and hidden once saved.</p>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
          <span>{error}</span>
          <button type="button" onClick={load} className="inline-flex items-center gap-1 font-semibold underline">
            <FiRefreshCw className="h-3.5 w-3.5" /> Try again
          </button>
        </div>
      ) : !data ? (
        <div className="space-y-3">
          {SERVICES.map((s) => (
            <div key={s.id} className="h-48 animate-pulse rounded-2xl bg-surface-muted" />
          ))}
        </div>
      ) : (
        <ul className="space-y-3">
          {SERVICES.map((meta) => (
            <ServiceCard key={meta.id} meta={meta} data={data.services[meta.id]} onSaved={setData} />
          ))}
        </ul>
      )}

      {data?.updated_at && data.updated_by && (
        <p className="text-xs text-muted">
          Last changed {when(data.updated_at)} by {data.updated_by}
        </p>
      )}
    </div>
  );
}
