import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Building2, Eye, EyeOff, KeyRound, LoaderCircle, Mail, type LucideIcon } from "lucide-react";
import { post, setToken, isCommunity, getRegistrationMode } from "../api";
import { Button, Input } from "../components/ui";
import { ThemeToggle } from "../theme";
import { siMongodb, siMysql, siPostgresql, type SimpleIcon } from "simple-icons";

type AuthMode = "login" | "signup";

function AuthField({
  id,
  label,
  icon: Icon,
  children,
}: {
  id: string;
  label: string;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-[12px] font-medium text-text">
        {label}
      </label>
      <div className="relative">
        {Icon && <Icon aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />}
        {children}
      </div>
    </div>
  );
}

const engines: { name: string; icon: SimpleIcon; className: string }[] = [
  { name: "PostgreSQL", icon: siPostgresql, className: "auth-engine-postgres" },
  { name: "MySQL", icon: siMysql, className: "auth-engine-mysql" },
  { name: "MongoDB", icon: siMongodb, className: "auth-engine-mongodb" },
];

function EngineMap() {
  return (
    <div className="auth-topology relative mt-10 w-full max-w-[34rem]" role="img" aria-label="PostgreSQL, MySQL, and MongoDB connect through NagaDB">
      <div className="auth-topology-orbit" />
      <div className="auth-wire auth-wire-top" />
      <div className="auth-wire auth-wire-middle" />
      <div className="auth-wire auth-wire-bottom" />
      {engines.map((engine) => (
        <div key={engine.name} className={`auth-engine-node ${engine.className}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true" className="h-4 w-4 shrink-0" style={{ fill: `#${engine.icon.hex}` }}>
            <path d={engine.icon.path} />
          </svg>
          <span>{engine.name}</span>
        </div>
      ))}
      <div className="auth-topology-hub">
        <img src="/logo.png" alt="" className="h-11 w-11 object-contain" />
        <span className="mt-1 text-[13px] font-semibold tracking-tight">NagaDB</span>
        <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-muted">Control plane</span>
      </div>
    </div>
  );
}

export function LoginPage() {
  const [mode, setMode] = useState<AuthMode>("login");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [showPassword, setShowPassword] = useState(false);
  const regMode = getRegistrationMode();

  const login = useMutation({
    mutationFn: (body: Record<string, unknown>) => post(mode === "login" ? "/v1/auth/login" : "/v1/orgs", body),
    onSuccess: (response: any) => {
      if (response.token) {
        setToken(response.token);
        const returnTo = new URLSearchParams(location.search).get("returnTo");
        location.href = returnTo?.startsWith("/member-invites/") ? returnTo : "/dashboard";
      } else {
        setMode("login");
        setNotice("Your workspace is ready. Sign in to continue.");
      }
    },
    onError: (cause: any) =>
      setError(
        cause.code === "REGISTRATION_CLOSED"
          ? "Registration is closed. Contact your administrator for access."
          : cause.code === "INVITE_REQUIRED" || cause.code === "INVALID_INVITE"
            ? "Enter a valid invite code to create a workspace."
            : cause.message,
      ),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(undefined);
    setNotice(undefined);
    const form = new FormData(event.currentTarget);
    login.mutate(
      mode === "login"
        ? { email: form.get("email"), password: form.get("password") }
        : {
            name: form.get("org"),
            adminEmail: form.get("email"),
            adminPassword: form.get("password"),
            ...(form.get("invite") ? { invite: form.get("invite") } : {}),
          },
    );
  };

  const changeMode = () => {
    setMode((current) => (current === "login" ? "signup" : "login"));
    setError(undefined);
    setNotice(undefined);
    setShowPassword(false);
  };

  const community = isCommunity();

  return (
    <div className="min-h-[100dvh] bg-bg text-text lg:grid lg:grid-cols-[minmax(0,1.08fr)_minmax(420px,0.92fr)]">
      <aside className="auth-visual relative hidden min-h-[100dvh] flex-col overflow-hidden px-9 py-8 lg:flex xl:px-14 xl:py-10">
        <div className="relative z-10 flex items-center gap-3">
          <img src="/logo.png" alt="" className="h-10 w-10 object-contain" />
          <span className="text-[15px] font-semibold tracking-tight">NagaDB</span>
        </div>

        <div className="relative z-10 my-auto flex w-full flex-col justify-center py-10">
          <div className="max-w-[35rem]">
            <p className="mb-5 flex items-center gap-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              Database operations
            </p>
            <h2 className="max-w-[11ch] text-[clamp(2.75rem,5vw,5rem)] font-semibold leading-[0.98] tracking-[-0.075em]">
              Every database. <span className="text-accent">In view.</span>
            </h2>
            <p className="mt-5 max-w-[34rem] text-[14px] leading-6 text-muted xl:text-[15px]">
              Manage PostgreSQL and MySQL operations, with native MongoDB visibility in the same control plane.
            </p>
          </div>
          <EngineMap />
        </div>

        <div className="relative z-10 flex items-center justify-between gap-4 border-t border-border/70 pt-5 text-[11px] text-muted">
          <span>{community ? "Community edition" : "NagaDB Cloud"}</span>
          <span className="font-mono text-[10px] tracking-wide">DATABASE CONTROL PLANE</span>
        </div>
      </aside>

      <main className="auth-form-pane flex min-h-[100dvh] flex-col">
        <header className="relative z-10 flex h-[76px] shrink-0 items-center justify-between px-5 sm:px-8 lg:justify-end lg:px-10">
          <div className="flex items-center gap-2.5 lg:hidden">
            <img src="/logo.png" alt="" className="h-8 w-8 object-contain" />
            <span className="text-[14px] font-semibold tracking-tight">NagaDB</span>
          </div>
          <ThemeToggle iconOnly className="h-9 w-9 justify-center rounded-lg border border-border text-muted hover:text-text" />
        </header>

        <div className="relative z-10 flex flex-1 items-center justify-center px-5 pb-10 pt-2 sm:px-8 lg:px-12">
          <section className="animate-in w-full max-w-[390px]" aria-labelledby="auth-title">
            <h1 id="auth-title" className="text-[30px] font-semibold leading-tight tracking-[-0.055em] sm:text-[34px]">
              {mode === "login" ? "Welcome back." : "Create your workspace."}
            </h1>
            <p className="mt-2 text-[13px] leading-5 text-muted">
              {mode === "login"
                ? "Sign in to continue to your NagaDB workspace."
                : community
                  ? "Set up your self-hosted community workspace."
                  : "Start a 14-day Business trial. No card required."}
            </p>

            <form onSubmit={submit} className="mt-8 space-y-5" aria-busy={login.isPending}>
              {mode === "signup" && (
                <AuthField id="auth-org" label="Organization name" icon={Building2}>
                  <Input
                    id="auth-org"
                    name="org"
                    required
                    autoComplete="organization"
                    placeholder="Your organization"
                    className="h-12 rounded-lg pl-10 pr-3 text-[13px]"
                  />
                </AuthField>
              )}

              {mode === "signup" && regMode === "invite" && (
                <AuthField id="auth-invite" label="Invite code" icon={KeyRound}>
                  <Input
                    id="auth-invite"
                    name="invite"
                    required
                    autoComplete="off"
                    placeholder="Enter your invite code"
                    className="h-12 rounded-lg pl-10 pr-3 text-[13px]"
                  />
                </AuthField>
              )}

              <AuthField id="auth-email" label="Email address" icon={Mail}>
                <Input
                  id="auth-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  inputMode="email"
                  spellCheck={false}
                  placeholder="you@company.com"
                  className="h-12 rounded-lg pl-10 pr-3 text-[13px]"
                />
              </AuthField>

              <AuthField id="auth-password" label="Password">
                <Input
                  id="auth-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  placeholder={mode === "login" ? "Enter your password" : "At least 8 characters"}
                  className="h-12 rounded-lg pl-3 pr-12 text-[13px]"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((visible) => !visible)}
                  className="absolute right-3 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-faint transition-colors hover:bg-surface3 hover:text-text"
                >
                  {showPassword ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
                </button>
              </AuthField>

              {error && (
                <div role="alert" className="rounded-lg border border-danger/25 bg-danger/10 px-3.5 py-3 text-[12px] leading-5 text-danger">
                  {error}
                </div>
              )}
              {notice && (
                <div role="status" className="rounded-lg border border-accent/25 bg-accent/10 px-3.5 py-3 text-[12px] leading-5 text-text">
                  {notice}
                </div>
              )}

              <Button
                type="submit"
                className="mt-1 h-12 w-full justify-between rounded-lg px-4 text-[13px] shadow-none hover:shadow-none"
                disabled={login.isPending}
              >
                <span>{login.isPending ? (mode === "login" ? "Signing in…" : "Creating workspace…") : (mode === "login" ? "Sign in" : "Create workspace")}</span>
                {login.isPending ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" /> : <ArrowRight aria-hidden="true" className="h-4 w-4" />}
              </Button>
            </form>

            <div className="mt-7 border-t border-border pt-5 text-[12px] text-muted">
              {regMode === "closed" ? (
                <p>Registration is closed on this instance.</p>
              ) : (
                <p>
                  {mode === "login" ? "New to NagaDB?" : "Already have a workspace?"}{" "}
                  <button type="button" onClick={changeMode} className="font-medium text-accent underline decoration-accent/30 underline-offset-4 transition-colors hover:decoration-accent">
                    {mode === "login" ? "Create an account" : "Sign in instead"}
                  </button>
                </p>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
