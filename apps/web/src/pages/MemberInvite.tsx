import { useState, type FormEvent } from "react";
import { Link, useParams } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Users } from "lucide-react";
import { get, getToken, post, setToken } from "../api";
import { Badge, Button, Card, Field, Input, SkeletonRows } from "../components/ui";

export function MemberInvitePage() {
  const { token } = useParams({ strict: false }) as { token: string };
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [accepted, setAccepted] = useState(false);
  const invite = useQuery({
    queryKey: ["member-invite", token],
    queryFn: () => get(`/v1/member-invites/${encodeURIComponent(token)}`),
    retry: false,
  });
  const accept = useMutation({
    mutationFn: () => post("/v1/member-invites/accept", {
      token,
      ...(canAcceptWithSession || !password ? {} : { password }),
    }),
    onSuccess: () => setAccepted(true),
    onError: (cause: any) => setError(cause.message ?? "Could not accept this invite."),
  });

  const signedInEmail = invite.data?.signedInEmail as string | null | undefined;
  const canAcceptWithSession = !!signedInEmail && signedInEmail.toLowerCase() === invite.data?.email?.toLowerCase();
  const returnTo = `/member-invites/${encodeURIComponent(token)}`;
  const signInUrl = `/login?returnTo=${encodeURIComponent(returnTo)}`;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    if (password !== confirmation) {
      setError("Passwords do not match.");
      return;
    }
    accept.mutate();
  };

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-bg px-4 py-10 text-text">
      <Card className="w-full max-w-md p-6 sm:p-8">
        <Link to="/login" className="mb-8 inline-flex items-center gap-2 text-[13px] font-semibold text-text">
          <img src="/logo.png" alt="" className="h-8 w-8 object-contain" /> NagaDB
        </Link>
        {accepted ? (
          <div className="space-y-4 pt-2">
            <CheckCircle2 className="h-8 w-8 text-accent" />
            <div>
              <h1 className="text-xl font-semibold tracking-tight">You’re in</h1>
              <p className="mt-2 text-[13px] leading-5 text-muted">Your membership is active. Sign in to open the workspace.</p>
            </div>
            <Link to="/login"><Button>Continue to sign in</Button></Link>
          </div>
        ) : invite.isLoading ? (
          <SkeletonRows n={3} />
        ) : invite.isError ? (
          <div className="space-y-4">
            <h1 className="text-xl font-semibold tracking-tight">Invite unavailable</h1>
            <p className="text-[13px] leading-5 text-muted">This invite link is invalid, expired, revoked, or already used. Ask the organization administrator for a new link.</p>
            <Link to="/login" className="text-[13px] text-accent hover:underline">Back to sign in</Link>
          </div>
        ) : (
          <>
            <div className="mb-6">
              <Badge tone="ok"><Users className="h-3 w-3" /> Workspace invitation</Badge>
              <h1 className="mt-4 text-xl font-semibold tracking-tight">Join {invite.data.orgName}</h1>
              <p className="mt-2 text-[13px] leading-5 text-muted">
                You’ve been invited as <span className="font-medium text-text">{invite.data.role}</span> using <span className="font-medium text-text">{invite.data.email}</span>.
              </p>
            </div>
            <form className="space-y-4" onSubmit={submit}>
              {canAcceptWithSession ? (
                <div className="rounded-md border border-accent/25 bg-accent/5 p-3 text-[12px] text-muted">
                  Signed in as <span className="font-medium text-text">{signedInEmail}</span>. No password needed.
                </div>
              ) : getToken() && signedInEmail ? (
                <div className="space-y-2 rounded-md border border-warn/25 bg-warn/5 p-3 text-[12px] text-muted">
                  This invite is for <span className="font-medium text-text">{invite.data.email}</span>, but you’re signed in as <span className="font-medium text-text">{signedInEmail}</span>.
                  <button type="button" className="block text-accent hover:underline" onClick={() => { setToken(null); location.href = signInUrl; }}>Sign in with the invited account</button>
                </div>
              ) : (
                <>
                  <p className="text-[12px] text-muted">
                    Already have a NagaDB account? <Link to="/login" search={{ returnTo }} className="text-accent hover:underline">Sign in first</Link> to accept without re-entering your password.
                  </p>
                  <Field label="Create password" hint="At least 8 characters. If you prefer, sign in above with your existing account instead.">
                    <Input type="password" autoComplete="new-password" minLength={8} maxLength={200} value={password} onChange={(event) => setPassword(event.target.value)} required autoFocus />
                  </Field>
                  <Field label="Confirm password">
                    <Input type="password" autoComplete="new-password" minLength={8} maxLength={200} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
                  </Field>
                </>
              )}
              {(error || accept.isError) && <p role="alert" className="text-[12px] text-danger">{error}</p>}
              <Button type="submit" disabled={accept.isPending || (!canAcceptWithSession && (password.length < 8 || !confirmation || password !== confirmation))} className="w-full justify-center">
                {accept.isPending ? "Joining…" : "Accept invitation"}
              </Button>
            </form>
          </>
        )}
      </Card>
    </main>
  );
}
