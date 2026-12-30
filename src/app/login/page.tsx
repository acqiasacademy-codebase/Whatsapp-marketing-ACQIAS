"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, BarChart3, Eye, EyeOff, MessageCircle, ShieldCheck, Timer } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [configured] = useState(Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const supabase = createClient();
      const { data, error: authError } = await supabase.auth.signInWithPassword({ email, password });
      if (authError) throw authError;
      if (data.user?.app_metadata?.role !== "admin") {
        await supabase.auth.signOut();
        throw new Error("Your account is signed in but does not have the admin role. Ask the workspace owner to grant app_metadata.role = admin in Supabase.");
      }
      router.replace("/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="bd-login-shell">
      <section className="bd-login-panel">
        <div className="bd-login-content">
          <div className="bd-login-brand">
            <span className="bd-brand-mark"><MessageCircle aria-hidden="true" /></span>
            <span className="bd-brand-name">Broadcast Desk</span>
          </div>
          <h1>Welcome back</h1>
          <p className="bd-login-lead">Sign in with your administrator account to manage campaigns, contacts and conversations.</p>
          {!configured ? (
            <div className="bd-notice">Supabase is not configured. Add <strong>NEXT_PUBLIC_SUPABASE_URL</strong> and <strong>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</strong> to your <code>.env.local</code> file, then restart the app.</div>
          ) : (
            <form onSubmit={handleSubmit} className="bd-login-form">
              <label className="bd-field">
                <span className="bd-field-label">Email address</span>
                <Input className="bd-w-full" type="email" value={email} onChange={setEmail} placeholder="you@company.com" autoComplete="username" required />
              </label>
              <label className="bd-field">
                <span className="bd-field-label">Password</span>
                <span className="bd-password-field">
                  <Input className="bd-w-full" inputClassName="bd-pr-10" type={showPassword ? "text" : "password"} value={password} onChange={setPassword} placeholder="Enter your password" autoComplete="current-password" required />
                  <button type="button" className="bd-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
              </label>
              {error && <div className="bd-form-error" role="alert">{error}</div>}
              <Button className="bd-login-submit" type="submit" disabled={loading}>
                {loading ? "Signing in…" : <>Sign in <ArrowRight size={15} /></>}
              </Button>
            </form>
          )}
          <p className="bd-login-foot">New accounts are created by an administrator in Supabase.</p>
        </div>
      </section>

      <aside className="bd-login-aside" aria-hidden="true">
        <div className="bd-aside-head">
          <h2>Every WhatsApp broadcast, in one calm workspace.</h2>
          <p>Send approved templates to consented contacts, reply to customers and watch delivery and read rates update as they happen.</p>
        </div>
        <div className="bd-aside-cards">
          <div className="bd-aside-card is-wide">
            <strong>Live message activity</strong>
            <span>Actual outbound activity and delivery updates appear here after WhatsApp is connected.</span>
          </div>
          <div className="bd-aside-card">
            <div className="bd-aside-icon"><ShieldCheck /></div>
            <strong>Consent first</strong>
            <span>Campaigns only reach contacts with recorded opt-in.</span>
          </div>
          <div className="bd-aside-card">
            <div className="bd-aside-icon"><Timer /></div>
            <strong>24-hour window</strong>
            <span>Reply in the inbox while the service window is open.</span>
          </div>
          <div className="bd-aside-card is-wide">
            <div className="bd-aside-icon"><BarChart3 /></div>
            <strong>Delivery &amp; read reports</strong>
            <span>Export campaign results to CSV whenever you need them.</span>
          </div>
        </div>
      </aside>
    </main>
  );
}
