"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { BarChart3, BookOpen, LayoutDashboard, MessageCircle, Search, Send, Settings, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const commands = [
  { label: "Go to overview", description: "Workspace dashboard", href: "/dashboard", icon: LayoutDashboard },
  { label: "Manage contacts", description: "Search and import customer contacts", href: "/contacts", icon: Users },
  { label: "Create a campaign", description: "Start a WhatsApp broadcast", href: "/campaigns", icon: Send },
  { label: "Open WhatsApp inbox", description: "Read and reply to customer messages", href: "/inbox", icon: MessageCircle },
  { label: "Message templates", description: "Review approved Meta templates", href: "/templates", icon: BookOpen },
  { label: "View reports", description: "Campaign delivery and read statistics", href: "/reports", icon: BarChart3 },
  { label: "Workspace settings", description: "Check API and webhook configuration", href: "/settings", icon: Settings },
];

type CommandPaletteProps = { onNavigate?: () => void };

export function CommandPalette({ onNavigate }: CommandPaletteProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const visibleCommands = useMemo(() => commands.filter((item) => `${item.label} ${item.description}`.toLowerCase().includes(query.toLowerCase())), [query]);

  function navigate(href: string) {
    setOpen(false);
    setQuery("");
    onNavigate?.();
    router.push(href);
  }

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((current) => !current);
      }
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
    else { setQuery(""); setActiveIndex(0); }
  }, [open]);

  function handleInputKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") { event.preventDefault(); setActiveIndex((index) => Math.min(index + 1, visibleCommands.length - 1)); }
    if (event.key === "ArrowUp") { event.preventDefault(); setActiveIndex((index) => Math.max(index - 1, 0)); }
    if (event.key === "Enter" && visibleCommands[activeIndex]) { event.preventDefault(); navigate(visibleCommands[activeIndex].href); }
  }

  return (
    <>
      <Button type="button" variant="secondary" size="sm" className="bd-command-trigger" aria-label="Open command palette" aria-keyshortcuts="Control+K Meta+K" onClick={() => setOpen(true)}>
        <Search size={15} aria-hidden="true" /><span>Search or jump to…</span><kbd>⌘ K</kbd>
      </Button>
      {open && <div className="bd-command-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
        <section className="bd-command-dialog" role="dialog" aria-modal="true" aria-label="Command palette">
          <div className="bd-command-search"><Search size={18} /><input ref={inputRef} value={query} onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }} onKeyDown={handleInputKeyDown} placeholder="Search pages and actions…" aria-label="Search pages and actions" /><button type="button" onClick={() => setOpen(false)} aria-label="Close command palette"><X size={17} /></button></div>
          <div className="bd-command-results" role="listbox" aria-label="Pages and actions">
            {visibleCommands.length ? visibleCommands.map((command, index) => {
              const Icon = command.icon;
              return <button type="button" role="option" aria-selected={index === activeIndex} key={command.href} className={`bd-command-item${index === activeIndex ? " is-active" : ""}`} onMouseEnter={() => setActiveIndex(index)} onClick={() => navigate(command.href)}><span className="bd-command-icon"><Icon size={17} /></span><span><strong>{command.label}</strong><small>{command.description}</small></span><kbd>↵</kbd></button>;
            }) : <div className="bd-command-empty">No results. Try a page name such as contacts or inbox.</div>}
          </div>
          <footer className="bd-command-footer">Use ↑ ↓ to navigate · Enter to open · Esc to close</footer>
        </section>
      </div>}
    </>
  );
}
