import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { post, setToken, isCommunity, getRegistrationMode } from "../api";
import { Button, Input, Field } from "../components/ui";

export function LoginPage() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState<string>();
  const regMode = getRegistrationMode();

  const login = useMutation({
    mutationFn: (b: any) => post(mode === "login" ? "/v1/auth/login" : "/v1/orgs", b),
    onSuccess: (r: any) => {
      if (r.token) {
        setToken(r.token);
        location.href = "/dashboard";
      } else setMode("login");
    },
    onError: (e: any) =>
      setError(
        e.code === "REGISTRATION_CLOSED"
          ? "Registration is closed."
          : e.code === "INVITE_REQUIRED" || e.code === "INVALID_INVITE"
            ? "A valid invite code is required."
            : e.message,
      ),
  });

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(undefined);
    const f = new FormData(e.currentTarget);
    login.mutate(
      mode === "login"
        ? { email: f.get("email"), password: f.get("password") }
        : {
            name: f.get("org"),
            adminEmail: f.get("email"),
            adminPassword: f.get("password"),
            ...(f.get("invite") ? { invite: f.get("invite") } : {}),
          },
    );
  };

  return (
    <div className="flex h-full">
      <div className="hidden flex-1 flex-col justify-between border-r border-border p-10 lg:flex">
        <div className="flex items-center gap-2.5">
          <img src="/logo.png" alt="NagaDB" className="h-9 w-9 object-contain" />
          <span className="text-[15px] font-semibold tracking-tight">NagaDB</span>
        </div>
        <div>
          <h2 className="max-w-md text-3xl font-semibold leading-tight tracking-tight">
            Your Postgres fleet, under one control plane.
          </h2>
          <p className="mt-3 max-w-sm text-[14px] leading-relaxed text-muted">
            Register servers. Provision isolated databases. Rotate credentials. Import databases. Audit everything.
          </p>
        </div>
        <div className="font-mono text-[11px] text-faint">
          {isCommunity() ? "v0 · community edition" : "v0 · closed beta"}
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center p-8">
        <div className="animate-in w-full max-w-sm">
          <h1 className="text-xl font-semibold tracking-tight">{mode === "login" ? "Sign in" : "Create your org"}</h1>
          <p className="mb-7 mt-1 text-[13px] text-muted">
            {mode === "login"
              ? "Welcome back."
              : isCommunity()
                ? "Self-hosted community edition."
                : "14-day Business trial. No card required."}
          </p>
          <form onSubmit={submit} className="space-y-3.5">
            {mode === "signup" && (
              <Field label="Organization name">
                <Input name="org" required placeholder="Acme Inc" />
              </Field>
            )}
            {mode === "signup" && regMode === "invite" && (
              <Field label="Invite code">
                <Input name="invite" required placeholder="inv_…" />
              </Field>
            )}
            <Field label="Email">
              <Input name="email" type="email" required placeholder="you@company.com" />
            </Field>
            <Field label="Password">
              <Input name="password" type="password" required minLength={8} />
            </Field>
            {error && (
              <div className="rounded-md border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>
            )}
            <Button className="w-full justify-center py-2" disabled={login.isPending}>
              {login.isPending ? "…" : mode === "login" ? "Sign in" : "Create org"}
            </Button>
          </form>
          {regMode === "closed" ? (
            <p className="mt-5 text-[12px] text-faint">Registration is closed on this instance.</p>
          ) : (
            <button
              onClick={() => setMode(mode === "login" ? "signup" : "login")}
              className="mt-5 text-[12px] text-muted transition-colors hover:text-text"
            >
              {mode === "login" ? "New here? Create an org" : "Already have an org? Sign in"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

