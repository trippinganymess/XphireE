"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await signIn("credentials", {
        email,
        password,
        redirect: false,
      });
      if (res?.ok && !res.error) {
        router.push("/today");
        router.refresh();
      } else {
        setError("Invalid email or password. Check your local credentials and try again.");
      }
    } catch {
      setError("Sign-in failed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-8 py-12">
      <div className="w-full max-w-[420px]">
        <div className="mb-6 flex items-center justify-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-on-primary">
            <ShieldCheck className="h-4 w-4" aria-hidden />
          </div>
          <div>
            <p className="text-title-sm leading-tight text-ink">
              PhantomX
            </p>
            <p className="mt-0.5 text-caption-uppercase text-muted">Evidence-first OSINT</p>
          </div>
        </div>

        <Card>
          <CardHeader className="gap-2">
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Sign in</CardTitle>
              <Badge>Local workspace</Badge>
            </div>
            <p className="text-caption text-muted">
              Uses the server-configured{" "}
              <code className="rounded-xs border border-hairline bg-canvas-soft px-1.5 py-0.5 font-mono text-code text-ink">AUTH_LOCAL_EMAIL</code>{" "}
              and{" "}
              <code className="rounded-xs border border-hairline bg-canvas-soft px-1.5 py-0.5 font-mono text-code text-ink">AUTH_LOCAL_PASSWORD</code>{" "}
              credentials.
            </p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="email"
                  className="text-caption font-medium text-ink"
                >
                  Email
                </label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="owner@opportunity.local"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="password"
                  className="text-caption font-medium text-ink"
                >
                  Password
                </label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="AUTH_LOCAL_PASSWORD"
                />
              </div>

              {error !== null ? (
                <p
                  role="alert"
                  className="rounded-md border border-semantic-error/30 bg-semantic-error/10 px-3 py-2 text-caption text-semantic-error"
                >
                  {error}
                </p>
              ) : null}

              <Button type="submit" disabled={isSubmitting} className="w-full">
                {isSubmitting ? "Signing in…" : "Sign in"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
