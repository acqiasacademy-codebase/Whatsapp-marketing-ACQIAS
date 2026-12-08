import Link from "next/link";
import { ArrowLeft, LayoutDashboard } from "lucide-react";

export default function NotFound() {
  return (
    <main className="bd-not-found-page">
      <section className="bd-not-found-card">
        <div className="bd-not-found-code">404</div>
        <h1>This page doesn’t exist</h1>
        <p>The page may have moved, or the address may be incorrect. Head back to your workspace to continue.</p>
        <Link href="/dashboard" className="bd-btn bd-btn-primary"><LayoutDashboard size={15} /> Back to overview <ArrowLeft size={14} /></Link>
      </section>
    </main>
  );
}
