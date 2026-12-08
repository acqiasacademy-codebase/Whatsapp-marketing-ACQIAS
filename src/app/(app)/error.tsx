"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

type AppErrorProps = { error: Error & { digest?: string }; reset: () => void };

export default function AppError({ error, reset }: AppErrorProps) {
  useEffect(() => {
    console.error("Broadcast Desk route error:", error);
  }, [error]);

  return (
    <main className="bd-app-error-page" role="alert">
      <section className="bd-app-error-card">
        <span className="bd-app-error-icon"><AlertTriangle size={20} /></span>
        <h1>Something went wrong</h1>
        <p>This page could not finish loading. Your saved contacts and campaign data have not been changed by this error.</p>
        {error.digest && <small>Reference: {error.digest}</small>}
        <div className="bd-app-error-actions">
          <Button type="button" onClick={() => reset()}><RefreshCw size={14} /> Try again</Button>
          <Link className="bd-btn bd-btn-secondary" href="/dashboard">Back to overview</Link>
        </div>
      </section>
    </main>
  );
}
