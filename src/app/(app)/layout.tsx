import { MessageCircle } from "lucide-react";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { createClient, isSupabaseConfigured } from "@/lib/supabase/server";

export default async function ProtectedLayout({ children }: { children: React.ReactNode }) {
  if (!isSupabaseConfigured()) {
    return (
      <div className="bd-setup-screen">
        <div className="bd-setup-card">
          <div className="bd-brand" style={{ padding: 0, marginBottom: 24 }}>
            <span className="bd-brand-mark"><MessageCircle size={20} aria-hidden="true" /></span><div><div className="bd-brand-name">Broadcast Desk</div><div className="bd-brand-caption">WhatsApp manager</div></div>
          </div>
          <h1>Connect your Supabase project</h1>
          <p>Add your Supabase URL and publishable key to <code>.env.local</code>, then restart the development server.</p>
          <code className="bd-setup-code">NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co<br />NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...</code>
          <p>Then run the SQL migration included in <code>supabase/migrations</code> and create your admin user in Supabase Authentication.</p>
        </div>
      </div>
    );
  }
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return <AppShell email={data.user.email || "Admin"}>{children}</AppShell>;
}
