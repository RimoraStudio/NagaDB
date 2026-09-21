import { RefreshCw, Wrench } from "lucide-react";

export function MaintenanceScreen({ message }: { message?: string }) {
  return (
    <div className="dot-grid flex h-full min-h-screen flex-col items-center justify-center bg-bg px-6 text-center">
      <img src="/logo.png" alt="NagaDB" className="mb-8 h-12 w-12 object-contain opacity-90" />
      <div className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-warn/30 bg-warn/10">
        <Wrench className="h-6 w-6 text-warn" />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">Under maintenance</h1>
      <p className="mt-2.5 max-w-md text-[13.5px] leading-relaxed text-muted">
        {message || "We're doing some work on the platform. Everything will be back shortly."}
      </p>
      <button
        onClick={() => location.reload()}
        className="mt-7 inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-4 py-2 text-[13px] text-muted transition-colors hover:border-border2 hover:text-text"
      >
        <RefreshCw className="h-3.5 w-3.5" /> Check again
      </button>
      <div className="mt-10 font-mono text-[10.5px] uppercase tracking-[0.2em] text-faint">
        nagadb · back soon
      </div>
    </div>
  );
}
