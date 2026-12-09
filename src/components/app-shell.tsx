"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowUpRight,
  BarChart3,
  BookOpen,
  ChevronRight,
  ChevronsUpDown,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  Send,
  Settings,
  Users,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

const navigationGroups = [
  {
    title: "Workspace",
    items: [
      { label: "Overview", href: "/dashboard", icon: LayoutDashboard },
      { label: "Contacts", href: "/contacts", icon: Users },
      { label: "WhatsApp inbox", href: "/inbox", icon: MessageCircle },
    ],
  },
  {
    title: "Broadcasting",
    items: [
      { label: "Campaigns", href: "/campaigns", icon: Send },
      { label: "Templates", href: "/templates", icon: BookOpen },
      { label: "Reports", href: "/reports", icon: BarChart3 },
    ],
  },
  { title: "System", items: [{ label: "Settings", href: "/settings", icon: Settings }] },
];
const pageTitles = Object.fromEntries(navigationGroups.flatMap((group) => group.items).map((item) => [item.href, item.label]));

export function AppShell({ email, children }: { email: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const initials = email.slice(0, 1).toUpperCase();
  const currentTitle = pageTitles[`/${pathname.split("/")[1] ?? ""}`] ?? "";

  async function logout() {
    await createClient().auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="bd-app-frame">
      {menuOpen && (
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMenuOpen(false)}
          className="bd-mobile-nav-backdrop"
        />
      )}

      <aside className={`bd-sidebar ${menuOpen ? "is-open" : ""}`}>
        <div className="bd-brand">
          <div className="bd-workspace">
            <div className="bd-brand-mark"><MessageCircle aria-hidden="true" /></div>
            <div>
              <div className="bd-brand-name">Broadcast Desk</div>
              <div className="bd-brand-caption">WhatsApp manager</div>
            </div>
            <ChevronsUpDown aria-hidden="true" />
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="bd-sidebar-close"
            aria-label="Close navigation menu"
            onClick={() => setMenuOpen(false)}
          >
            <X />
          </Button>
        </div>

        <nav aria-label="Main navigation">
          {navigationGroups.map((group) => (
            <div key={group.title}>
              <div className="bd-nav-section">{group.title}</div>
              <div className="bd-nav-list">
                {group.items.map(({ label, href, icon: Icon }) => {
                  const active = pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`));
                  return (
                    <Link
                      key={href}
                      href={href}
                      className={`bd-nav-link ${active ? "is-active" : ""}`}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMenuOpen(false)}
                    >
                      <Icon aria-hidden="true" />
                      <span>{label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="bd-sidebar-bottom">
          <div className="bd-promo">
            <div className="bd-promo-art" aria-hidden="true" />
            <div className="bd-promo-title">Connect WhatsApp Cloud API</div>
            <div className="bd-promo-copy">Check your connection, webhook and worker setup.</div>
            <Link href="/settings" className="bd-btn bd-btn-primary bd-btn-small" onClick={() => setMenuOpen(false)}>Open settings <ArrowUpRight /></Link>
          </div>
          <div className="bd-user-row">
            <div className="bd-avatar" aria-hidden="true">{initials}</div>
            <div className="bd-user-meta">
              <div className="bd-user-name">{email}</div>
              <div className="bd-user-role">Administrator</div>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="bd-icon-button"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => void logout()}
            >
              <LogOut />
            </Button>
          </div>
        </div>
      </aside>
      <main className="bd-main-area">
        <header className="bd-topbar">
          <div className="bd-topbar-left">
            <Button
              variant="ghost"
              size="icon"
              className="bd-icon-button bd-mobile-menu"
              aria-label="Open navigation menu"
              onClick={() => setMenuOpen(true)}
            >
              <Menu />
            </Button>
            <nav className="bd-breadcrumb" aria-label="Breadcrumb">
              <Link href="/dashboard">Dashboard</Link>
              {currentTitle && currentTitle !== "Overview" && <><ChevronRight aria-hidden="true" /><strong>{currentTitle}</strong></>}
            </nav>
          </div>
        </header>
        <div className="bd-content">{children}</div>
      </main>
    </div>
  );
}
