import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, Copy, History, Play, Terminal, Trash2 } from "lucide-react";
import { post } from "../api";
import { Badge, Button, Card, Field } from "../components/ui";
import { useCan } from "../perm";
import { redisCommandPolicy } from "@nagadb/shared";

type RedisDatabase = { key: string; serverId: string; database: string; readOnly?: boolean };

const COMMAND_PRESETS = ["PING", "DBSIZE", "INFO keyspace", "GET key", "TYPE key", "TTL key", "SET key value"];

function tokenize(input: string) {
  const args: string[] = [];
  let token = "";
  let quote = "";
  let escaped = false;
  let started = false;
  for (const char of input.trim()) {
    if (escaped) { token += char; escaped = false; started = true; continue; }
    if (char === "\\") { escaped = true; started = true; continue; }
    if (quote) {
      if (char === quote) quote = "";
      else token += char;
      started = true;
      continue;
    }
    if (char === "'" || char === '"') { quote = char; started = true; continue; }
    if (/\s/.test(char)) {
      if (started) { args.push(token); token = ""; started = false; }
      continue;
    }
    token += char;
    started = true;
  }
  if (escaped || quote) throw new Error("Finish the escaped character or quote before running the command.");
  if (started) args.push(token);
  if (!args.length) throw new Error("Enter a Redis command.");
  return args;
}

export function RedisConsole({ database }: { database: RedisDatabase }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [lastCommand, setLastCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const canRead = useCan("databases:read", { serverId: database.serverId, dbKey: database.key });
  const canWrite = useCan("databases:write", { serverId: database.serverId, dbKey: database.key }) && !database.readOnly;
  const canServerRead = useCan("servers:read", { serverId: database.serverId });
  const canServerWrite = useCan("servers:write", { serverId: database.serverId });
  const command = useMutation({
    mutationFn: ({ args, confirmed }: { args: string[]; confirmed: boolean }) =>
      post(`/v1/databases/${encodeURIComponent(database.key)}/redis/command`, { args, confirmed }),
  });

  let previewPolicy: ReturnType<typeof redisCommandPolicy> | undefined;
  try {
    if (draft.trim()) previewPolicy = redisCommandPolicy(tokenize(draft), Number(database.database));
  } catch {
    previewPolicy = undefined;
  }
  const scopeBlocked = previewPolicy?.scope === "server-read" && !canServerRead
    || previewPolicy?.scope === "server-write" && !canServerWrite
    || previewPolicy?.writes && !canWrite;
  const policyLabel = !previewPolicy ? "Ready" : !previewPolicy.allowed || scopeBlocked
    ? "Blocked by policy"
    : previewPolicy.confirm ? "Confirmation required"
      : previewPolicy.scope === "server-read" ? "Server read"
        : previewPolicy.scope === "server-write" ? "Server write"
          : previewPolicy.writes ? "Database write" : "Database read";
  const policyTone = !previewPolicy ? "neutral" : !previewPolicy.allowed || scopeBlocked ? "bad"
    : previewPolicy.confirm || previewPolicy.writes ? "warn" : "ok";

  const run = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    let args: string[];
    try { args = tokenize(draft); }
    catch (e) { setError(e instanceof Error ? e.message : "Invalid command."); return; }
    const policy = redisCommandPolicy(args, Number(database.database));
    if (!policy.allowed) { setError(policy.reason ?? "This command is disabled."); return; }
    if (policy.writes && !canWrite) { setError("This command needs database write scope, and the server must not be read-only."); return; }
    if (policy.scope === "server-read" && !canServerRead) { setError("This command needs server read scope."); return; }
    if (policy.scope === "server-write" && !canServerWrite) { setError("This command needs server write scope."); return; }
    if (policy.confirm && !window.confirm(`Run ${policy.command} against registered Redis DB ${database.database}? This command may change or delete data or server state.`)) return;
    const submitted = draft.trim();
    setLastCommand(submitted);
    setHistory((items) => [...items.filter((item) => item !== submitted), submitted].slice(-20));
    setHistoryCursor(null);
    command.mutate({ args, confirmed: policy.confirm });
  };

  const onCommandKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowUp" && history.length) {
      event.preventDefault();
      const next = historyCursor === null ? history.length - 1 : Math.max(0, historyCursor - 1);
      setHistoryCursor(next);
      setDraft(history[next]);
    } else if (event.key === "ArrowDown" && historyCursor !== null) {
      event.preventDefault();
      if (historyCursor >= history.length - 1) {
        setHistoryCursor(null);
        setDraft("");
      } else {
        const next = historyCursor + 1;
        setHistoryCursor(next);
        setDraft(history[next]);
      }
    }
  };

  const fillPreset = (value: string) => {
    setDraft(value);
    setError("");
    command.reset();
    inputRef.current?.focus();
  };
  const resultText = command.data ? JSON.stringify(command.data.result, null, 2) ?? "null" : "";
  const clearOutput = () => {
    command.reset();
    setLastCommand("");
    setError("");
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-accent/20 bg-accent/5">
              <Terminal className="h-4 w-4 text-accent" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-text">Command console</h2>
              <p className="mt-1 text-[11px] leading-4 text-muted">Run Redis commands against DB {database.database}. Arguments are passed directly, not through a shell.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge>DB {database.database}</Badge>
            <Badge tone={database.readOnly ? "warn" : "neutral"}>{database.readOnly ? "read-only server" : "64 KB output limit"}</Badge>
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-faint">Quick commands</span>
            <span className="text-[10px] text-faint">Select to fill · edit arguments before running</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {COMMAND_PRESETS.map((preset) => (
              <Button key={preset} type="button" variant="outline" className="px-2 py-1 font-mono text-[10px]" onClick={() => fillPreset(preset)}>{preset}</Button>
            ))}
          </div>
        </div>

        <form onSubmit={run} className="mt-4">
          <Field label="Command" hint="Quote arguments that contain spaces. ↑ / ↓ browses recent commands.">
            <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
              <div className="relative min-w-[180px] flex-1">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-[11px] text-accent">&gt;</span>
                <input
                  ref={inputRef}
                  value={draft}
                  onChange={(event) => { setDraft(event.target.value); setError(""); }}
                  onKeyDown={onCommandKeyDown}
                  placeholder="GET session:123"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-md border border-accent/20 bg-[#090b0c] px-2.5 py-1.5 pl-8 font-mono text-[12px] text-text outline-none placeholder:text-faint focus:border-accent/50 focus:ring-2 focus:ring-accent/10"
                  disabled={!canRead || command.isPending}
                />
              </div>
              <Button type="submit" disabled={!canRead || command.isPending || !draft.trim()} className="h-10 px-4">
                <Play className="h-3.5 w-3.5" /> {command.isPending ? "Running…" : "Run command"}
              </Button>
            </div>
          </Field>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Badge tone={policyTone}>{policyLabel}</Badge>
              {previewPolicy && <span className="truncate text-[10px] text-faint">{previewPolicy.reason ?? (previewPolicy.confirm ? "May change data or server state" : previewPolicy.writes ? "Requires database write access" : "Read-only operation")}</span>}
            </div>
            {!canRead && <span className="text-[10px] text-warn">Database read scope required.</span>}
          </div>
        </form>

        {history.length > 0 && (
          <div className="mt-3 flex min-w-0 items-start gap-2 border-t border-line pt-3">
            <History className="mt-1 h-3.5 w-3.5 shrink-0 text-faint" />
            <div className="flex min-w-0 flex-wrap gap-1.5" aria-label="Recent commands">
              {[...history].reverse().slice(0, 5).map((item) => (
                <button key={item} type="button" onClick={() => fillPreset(item)} title={`Reuse ${item}`} className="max-w-full truncate rounded border border-line px-2 py-1 font-mono text-[10px] text-muted transition-colors hover:border-accent/40 hover:text-text">{item}</button>
              ))}
            </div>
          </div>
        )}
        {database.readOnly && canRead && <p className="mt-3 rounded-md border border-warn/20 bg-warn/5 px-3 py-2 text-[11px] text-warn">This server is registered as read-only. Mutating and server-write commands are blocked.</p>}
        {error && <p role="alert" className="mt-3 rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[11px] text-danger">{error}</p>}
        {command.isError && <p role="alert" className="mt-3 rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[11px] text-danger">{(command.error as Error).message}</p>}
      </Card>

      <Card className="min-h-48 overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5">
          <span className="font-mono text-[10px] text-accent">DB {database.database} &gt;</span>
          <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">{lastCommand || "Output"}</span>
          {command.data && <Badge tone="ok">Success</Badge>}
          {command.data?.truncated && <Badge tone="warn">truncated</Badge>}
          {command.data && (
            <Button type="button" variant="ghost" className="px-2 py-1 text-[10px]" onClick={async () => {
              await navigator.clipboard.writeText(resultText);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }} title="Copy output">
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </Button>
          )}
          {(command.data || command.isError || lastCommand) && (
            <Button type="button" variant="ghost" className="px-2 py-1 text-[10px]" onClick={clearOutput} title="Clear output">
              <Trash2 className="h-3.5 w-3.5" /> Clear
            </Button>
          )}
        </div>
        <pre className="max-h-[32rem] min-h-36 overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-[11px] leading-5 text-text">
          {command.isPending ? "Running command…" : command.data ? resultText : command.isError ? "Command failed. Review the error above, then edit and retry." : "Results appear here. Try PING, DBSIZE, or GET key from the quick commands."}
        </pre>
      </Card>
    </div>
  );
}
