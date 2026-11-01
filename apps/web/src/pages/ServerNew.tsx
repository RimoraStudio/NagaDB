import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { scopeAllows } from "@nagadb/shared";
import { toast } from "sonner";
import { get, post } from "../api";
import { Button, Card, Field, Input, PageHeader, Select } from "../components/ui";
import { ENGINE_CHOICES, EngineIcon, parseConnString } from "./Servers";

const STEPS = ["Engine", "Connection", "Details"];

export function NewServerPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string>();
  const { data: me } = useQuery({ queryKey: ["me"], queryFn: () => get("/v1/auth/me") });
  const [engineId, setEngineId] = useState("postgres");
  const [parsed, setParsed] = useState<ReturnType<typeof parseConnString>>(null);
  const [connStr, setConnStr] = useState("");
  const meta = ENGINE_CHOICES.find((e) => e.id === engineId)!;
  const canSetDefault = scopeAllows(me?.caller?.scopes ?? [], "servers:write");
  const formRef = useRef<HTMLFormElement>(null);
  const create = useMutation({
    mutationFn: (b: any) => post("/v1/servers", b),
    onSuccess: (s: any) => {
      const grant = `servers:write@server:${s.id}`;
      qc.setQueryData(["me"], (current: any) =>
        current?.caller
          ? { ...current, caller: { ...current.caller, scopes: current.caller.scopes.includes("*") ? current.caller.scopes : [...current.caller.scopes, grant] } }
          : current,
      );
      qc.invalidateQueries({ queryKey: ["servers"] });
      qc.invalidateQueries({ queryKey: ["metrics"] });
      navigate({ to: "/dashboard/servers/$id", params: { id: s.id }, search: { tab: "overview" } });
    },
    onError: (e: any) => setError(`${e.message} (${e.code ?? ""})`),
  });

  return (
    <div className="mx-auto max-w-2xl">
      <Link
        to="/dashboard/servers"
        className="mb-4 inline-flex items-center gap-1.5 text-[12px] text-muted transition-colors hover:text-text"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> All servers
      </Link>
      <PageHeader title="Add server" hint="Register a database server to manage." />

      <div className="mb-6 flex items-center gap-1.5">
        {STEPS.map((s, i) => (
          <div key={s} className="flex items-center gap-1.5">
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold ${
                i === step ? "bg-accent text-black" : i < step ? "bg-accent/20 text-accent" : "bg-surface2 text-faint"
              }`}
            >
              {i + 1}
            </span>
            <span className={`text-[12px] ${i === step ? "text-text" : "text-faint"}`}>{s}</span>
            {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-line" />}
          </div>
        ))}
      </div>

      <Card className="p-6">
        <form
          ref={formRef}
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            create.mutate({
              name: f.get("name"),
              engine: engineId,
              host: parsed?.host ?? f.get("host"),
              port: parsed?.port ?? Number(f.get("port") || meta.port),
              adminUser: parsed?.adminUser ?? f.get("adminUser"),
              adminPassword: parsed?.adminPassword ?? f.get("adminPassword"),
              ssl: parsed?.ssl ?? f.get("ssl"),
              mongoOptions: parsed?.mongoOptions,
              isDefault: f.get("isDefault") === "on",
              provider: f.get("provider") || undefined,
              region: f.get("region") || undefined,
              size: f.get("size") || undefined,
            });
          }}
        >
          <div className={step === 0 ? "space-y-2" : "hidden"}>
            <div className="text-[12px] text-muted">Pick the database engine to connect.</div>
            <div className="grid grid-cols-2 gap-2">
              {ENGINE_CHOICES.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  disabled={e.soon}
                  onClick={() => {
                    setEngineId(e.id);
                    setParsed(null);
                    setConnStr("");
                  }}
                  className={
                    engineId === e.id
                      ? "rounded-md border border-accent/50 bg-accent/10 px-3 py-3 text-left"
                      : e.soon
                        ? "cursor-not-allowed rounded-md border border-line px-3 py-3 text-left opacity-50"
                        : "rounded-md border border-line px-3 py-3 text-left transition-colors hover:bg-panel"
                  }
                >
                  <div className="flex items-center gap-2">
                    <EngineIcon icon={e.icon} className={`h-4 w-4 shrink-0 ${e.soon ? "opacity-40 grayscale" : ""}`} />
                    <div className={`text-[13px] font-medium ${engineId === e.id ? "text-accent" : "text-text"}`}>
                      {e.label}
                      {e.beta && (
                        <span
                          className="ml-1.5 inline-flex rounded border border-warn/25 bg-warn/10 px-1.5 py-0.5 align-middle text-[9px] font-semibold uppercase tracking-wider text-warn"
                          title="Beta engine support"
                        >
                          beta
                        </span>
                      )}
                      {e.soon && (
                        <span className="ml-1.5 rounded bg-surface2 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-faint">
                          soon
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-faint">
                    {e.desc} · :{e.port}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className={step === 1 ? "space-y-3" : "hidden"}>
            <Field label="Connection string (optional)">
              <Input
                name="connstr"
                className="w-full rounded-md border border-border bg-surface2 px-2.5 py-1.5 font-mono text-[13px] text-text outline-none transition-colors placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10"
                placeholder={`${meta.scheme}://user:pw@host:${meta.port}/db`}
                value={connStr}
                onChange={(e) => {
                  setConnStr(e.target.value);
                  setParsed(parseConnString(e.target.value));
                }}
              />
            </Field>
            {connStr && !parsed && (
              <div className="rounded-md border border-warn/25 bg-warn/10 px-3 py-1.5 text-[12px] text-warn">
                Couldn't parse that connection string.
              </div>
            )}
            <div className="grid grid-cols-3 gap-2" key={`h-${JSON.stringify(parsed)}-${engineId}`}>
              <div className="col-span-2">
                <Field label="Host">
                  <Input name="host" required={step === 1} placeholder="db.internal" defaultValue={parsed?.host} />
                </Field>
              </div>
              <Field label="Port">
                <Input name="port" type="number" defaultValue={parsed?.port ?? meta.port} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2" key={`creds-${JSON.stringify(parsed)}`}>
              <Field label="Admin user">
                  <Input name="adminUser" required={step === 1 && engineId !== "redis"} placeholder={engineId === "redis" ? "default (optional)" : "postgres"} defaultValue={parsed?.adminUser} />
              </Field>
              <Field label="Admin password">
                  <Input name="adminPassword" type="password" required={step === 1 && engineId !== "redis"} defaultValue={parsed?.adminPassword} />
              </Field>
            </div>
            <Field label="SSL">
              <Select name="ssl" defaultValue={parsed?.ssl ?? (engineId === "mongodb" ? "disable" : "require")} key={`ssl-${engineId}-${JSON.stringify(parsed)}`}>
                <option value="require">require</option>
                <option value="verify-full">verify-full</option>
                <option value="disable">disable</option>
              </Select>
            </Field>
          </div>

          <div className={step === 2 ? "space-y-3" : "hidden"}>
            <Field label="Name">
              <Input name="name" required={step === 2} placeholder="prod-pg-1" />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Provider">
                <Input name="provider" placeholder="aws / hetzner / self" />
              </Field>
              <Field label="Region">
                <Input name="region" placeholder="us-east-1" />
              </Field>
              <Field label="Size">
                <Input name="size" placeholder="db.t3.micro" />
              </Field>
            </div>
            {canSetDefault && (
              <label className="flex items-center gap-2 text-[13px] text-muted">
                <input type="checkbox" name="isDefault" className="accent-[#3ddc84]" /> Default server for new databases
              </label>
            )}
          </div>

          {error && (
            <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">
              {error}
            </div>
          )}
          <div className="flex justify-between gap-2 pt-1">
            <div>
              {step > 0 && (
                <Button variant="ghost" type="button" onClick={() => setStep(step - 1)}>
                  Back
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" type="button" onClick={() => navigate({ to: "/dashboard/servers" })}>
                Cancel
              </Button>
              {step < STEPS.length - 1 ? (
                <Button
                  type="button"
                  onClick={() => {
                    const f = formRef.current;
                    if (step === 1 && f && !f.checkValidity()) {
                      f.reportValidity();
                      return;
                    }
                    setStep(step + 1);
                  }}
                >
                  Continue
                </Button>
              ) : (
                <Button disabled={create.isPending}>
                  {create.isPending ? "Testing connection…" : "Add server"}
                </Button>
              )}
            </div>
          </div>
        </form>
      </Card>
    </div>
  );
}
