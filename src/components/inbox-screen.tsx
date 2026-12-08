"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, MessageCircle, RefreshCw, Search, Send, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeading, PageError, Toast, formatTime } from "@/components/ui";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/lib/use-debounced-value";

type Contact = { id: string; name: string; phone: string; email?: string | null };
type Conversation = { id: string; contact_id: string; unread_count: number; last_message_at: string | null; last_message_preview: string | null; contact: Contact | null };
type Message = { id: string; direction: "inbound" | "outbound"; message_type: string; body: string; status: string; created_at: string; wamid?: string | null; error_message?: string | null };

export function InboxScreen() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [lastInboundAt, setLastInboundAt] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [listError, setListError] = useState("");
  const [conversationError, setConversationError] = useState("");
  const [sendError, setSendError] = useState("");
  const [toast, setToast] = useState("");
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const debouncedSearch = useDebouncedValue(search, 200);
  const bottomRef = useRef<HTMLDivElement>(null);
  const pollingRef = useRef(false);
  const sendingRef = useRef(false);
  const messageRequestRef = useRef(0);
  const messageAbortRef = useRef<AbortController | null>(null);
  const loadingConversationIdRef = useRef<string | null>(null);
  const loadedMessagesForRef = useRef<string | null>(null);
  const acceptedLocalMessagesRef = useRef<Record<string, Message[]>>({});
  const selectedIdRef = useRef(selectedId);

  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);

  const loadConversations = useCallback(async () => {
    try {
      const response = await fetch("/api/inbox", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load inbox.");
      setConversations(payload.conversations || []);
      if (!selectedId && payload.conversations?.length) setSelectedId(payload.conversations[0].id);
      setListError("");
    } catch (err) { setListError(err instanceof Error ? err.message : "Inbox unavailable."); }
    finally { setLoading(false); }
  }, [selectedId]);

  const loadMessages = useCallback(async (id: string) => {
    if (!id) {
      messageRequestRef.current += 1;
      messageAbortRef.current?.abort();
      messageAbortRef.current = null;
      loadingConversationIdRef.current = null;
      loadedMessagesForRef.current = null;
      setMessages([]);
      setLastInboundAt(null);
      setConversationError("");
      setLoadingMessages(false);
      return;
    }
    if (sendingRef.current || loadingConversationIdRef.current === id) return;
    messageAbortRef.current?.abort();
    const controller = new AbortController();
    messageAbortRef.current = controller;
    loadingConversationIdRef.current = id;

    // Only show a skeleton when opening a conversation for the first time.
    // Background refreshes keep the existing message history on screen.
    const needsInitialLoad = loadedMessagesForRef.current !== id;
    if (needsInitialLoad) setConversationError("");
    const requestId = ++messageRequestRef.current;
    if (needsInitialLoad) {
      setMessages([]);
      setLastInboundAt(null);
      setLoadingMessages(true);
    }
    try {
      const response = await fetch(`/api/inbox/${id}`, { cache: "no-store", signal: controller.signal });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load conversation.");
      if (requestId !== messageRequestRef.current) return;
      const persistedMessages = (payload.messages || []) as Message[];
      const localAccepted = acceptedLocalMessagesRef.current[id] || [];
      const mergedMessages = [...persistedMessages, ...localAccepted.filter((local) => !persistedMessages.some((saved) => saved.wamid && saved.wamid === local.wamid))]
        .sort((left, right) => new Date(left.created_at).getTime() - new Date(right.created_at).getTime());
      setMessages(mergedMessages);
      setLastInboundAt(payload.conversation?.lastInboundAt || null);
      loadedMessagesForRef.current = id;
      setConversationError("");
      setConversations((current) => current.map((conversation) => conversation.id === id ? { ...conversation, unread_count: 0 } : conversation));
    } catch (err) {
      if (requestId === messageRequestRef.current) setConversationError(err instanceof Error ? err.message : "Conversation unavailable.");
    } finally {
      if (requestId === messageRequestRef.current) {
        if (needsInitialLoad) setLoadingMessages(false);
        loadingConversationIdRef.current = null;
        messageAbortRef.current = null;
      }
    }
  }, []);

  useEffect(() => { void loadConversations(); }, [loadConversations]);
  useEffect(() => {
    const poll = async () => {
      if (document.visibilityState !== "visible" || pollingRef.current || sendingRef.current) return;
      pollingRef.current = true;
      try {
        await loadConversations();
        if (selectedId) await loadMessages(selectedId);
      } finally {
        pollingRef.current = false;
      }
    };
    const interval = window.setInterval(() => { void poll(); }, 8000);
    const onVisible = () => { if (document.visibilityState === "visible") void poll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", onVisible); };
  }, [loadConversations, loadMessages, selectedId]);
  useEffect(() => { if (selectedId) void loadMessages(selectedId); }, [selectedId, loadMessages]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length, selectedId]);

  const visibleConversations = conversations.filter((conversation) => `${conversation.contact?.name || ""} ${conversation.contact?.phone || ""} ${conversation.last_message_preview || ""}`.toLowerCase().includes(debouncedSearch.toLowerCase()));
  const selectedConversation = conversations.find((conversation) => conversation.id === selectedId) || null;
  const inboundAge = lastInboundAt ? Date.now() - new Date(lastInboundAt).getTime() : Number.POSITIVE_INFINITY;
  const windowOpen = Boolean(lastInboundAt && Number.isFinite(inboundAge) && inboundAge >= 0 && inboundAge <= 24 * 60 * 60 * 1000);

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !text.trim()) return;
    const messageText = text.trim();
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true); setSendError("");
    // Prevent an older poll response from replacing the optimistic reply.
    messageRequestRef.current += 1;
    messageAbortRef.current?.abort();
    messageAbortRef.current = null;
    loadingConversationIdRef.current = null;
    setLoadingMessages(false);
    const conversationId = selectedId;
    const optimisticId = `optimistic-${Date.now()}`;
    const optimisticMessage: Message = { id: optimisticId, direction: "outbound", message_type: "text", body: messageText, status: "sending", created_at: new Date().toISOString() };
    setMessages((current) => [...current, optimisticMessage]);
    setText("");
    setConversations((current) => current.map((conversation) => conversation.id === selectedId ? { ...conversation, last_message_preview: messageText.slice(0, 180), last_message_at: optimisticMessage.created_at } : conversation));
    try {
      const response = await fetch(`/api/inbox/${conversationId}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: messageText }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Message could not be sent.");
      if (payload.accepted && !payload.message) {
        const acceptedMessage: Message = { ...optimisticMessage, id: `accepted-${payload.wamid}`, wamid: payload.wamid, status: "sent · history not saved", created_at: payload.sentAt || optimisticMessage.created_at };
        acceptedLocalMessagesRef.current[conversationId] = [...(acceptedLocalMessagesRef.current[conversationId] || []), acceptedMessage];
        setMessages((current) => current.map((message) => message.id === optimisticId ? acceptedMessage : message));
        setToast("WhatsApp accepted the reply, but local history could not be saved. Do not resend it.");
        void loadConversations();
        return;
      }
      if (!payload.message) throw new Error("The server did not return a saved message record. Refresh the conversation before retrying.");
      setMessages((current) => current.map((message) => message.id === optimisticId ? payload.message : message));
      setToast("Message sent");
      void loadConversations();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Message could not be sent.";
      setMessages((current) => current.filter((item) => item.id !== optimisticId));
      if (selectedIdRef.current === conversationId) {
        setText(messageText);
        setSendError(message);
      } else {
        setToast(`Reply could not be sent: ${message}`);
      }
      void loadConversations();
    } finally {
      sendingRef.current = false;
      setSending(false);
      if (selectedIdRef.current && selectedIdRef.current !== conversationId) void loadMessages(selectedIdRef.current);
    }
  }

  return (
    <>
      <PageHeading title="WhatsApp inbox" subtitle="View incoming customer messages and reply while the 24-hour service window is open." action={<Button variant="secondary" onClick={() => { void loadConversations(); if (selectedId) void loadMessages(selectedId); }} disabled={loading}><RefreshCw size={15} /> Refresh</Button>} />
      {(listError || conversationError) && <PageError message={listError || conversationError} onRetry={() => { void loadConversations(); if (selectedId) void loadMessages(selectedId); }} />}
      <section className={`bd-card bd-inbox-layout ${mobileChatOpen ? "has-mobile-chat-open" : ""}`}>
        <aside className="bd-inbox-list">
          <div className="bd-inbox-list-head"><div className="bd-card-title" style={{ marginBottom: 14 }}>Conversations <span style={{ color: "var(--bd-faint)", fontWeight: 500 }}>({conversations.length})</span></div><div className="bd-search-box" style={{ minWidth: 0 }}><Search /><input aria-label="Search conversations" placeholder="Search conversations" value={search} onChange={(event) => setSearch(event.target.value)} /></div></div>
          <div className="bd-inbox-threads">
            {loading ? <div className="bd-inbox-loading"><span /><span /><span /><span /></div> : visibleConversations.map((conversation) => <button type="button" key={conversation.id} className={`bd-thread ${selectedId === conversation.id ? "is-active" : ""}`} aria-pressed={selectedId === conversation.id} onClick={() => { setSelectedId(conversation.id); setMobileChatOpen(true); }}>
              <div className="bd-thread-avatar">{(conversation.contact?.name || "?").slice(0, 1).toUpperCase()}</div>
              <div className="bd-thread-main"><div className="bd-thread-line"><span className="bd-thread-name">{conversation.contact?.name || "Unknown contact"}</span><span className="bd-thread-time">{formatTime(conversation.last_message_at)}</span></div><div className="bd-thread-preview">{conversation.last_message_preview || conversation.contact?.phone}</div></div>
              {conversation.unread_count > 0 && <span className="bd-unread">{conversation.unread_count}</span>}
            </button>)}
            {!loading && !visibleConversations.length && <div className="bd-inbox-list-empty"><MessageCircle size={18} aria-hidden="true" /><div>{search ? "No matching conversations" : "No conversations yet"}</div>{!search && <span>New customer messages will appear here.</span>}</div>}
          </div>
        </aside>
        <div className="bd-chat-panel">
          {selectedConversation ? <>
            <div className="bd-chat-head"><button type="button" className="bd-mobile-chat-back" onClick={() => setMobileChatOpen(false)} aria-label="Back to conversations"><ChevronLeft size={18} /></button><div className="bd-thread-avatar">{(selectedConversation.contact?.name || "?").slice(0, 1).toUpperCase()}</div><div style={{ flex: 1 }}><div className="bd-primary-cell">{selectedConversation.contact?.name || "Unknown contact"}</div><div className="bd-secondary-cell">{selectedConversation.contact?.phone}</div></div></div>
            <div className="bd-chat-messages" aria-live="polite" aria-relevant="additions text" aria-busy={loadingMessages}>
              {loadingMessages ? <div className="bd-message-skeletons"><span /><span /><span /><span /></div> : messages.map((message) => <div key={message.id} className={`bd-chat-bubble ${message.direction === "outbound" ? "is-outbound" : "is-inbound"}`}><div>{message.body}</div><div className="bd-chat-time">{formatTime(message.created_at)}{message.direction === "outbound" ? ` · ${message.status}` : ""}</div>{message.error_message && <div style={{ color: "var(--bd-danger)", fontSize: 11, marginTop: 5 }}>{message.error_message}</div>}</div>)}
              {!loadingMessages && !messages.length && <EmptyState title="No messages in this conversation" description="Incoming WhatsApp messages will appear here." />}
              <div ref={bottomRef} />
            </div>
            {sendError && <div className="bd-chat-send-error" role="alert">{sendError} Your draft has been restored; review it and try again.</div>}
            <form className="bd-chat-compose" onSubmit={sendMessage}>
              <Input className="bd-w-full" value={text} onChange={(value) => { setText(value); setSendError(""); }} placeholder={windowOpen ? "Write a reply…" : "24-hour window closed"} isDisabled={!windowOpen || sending} />
              <Button type="submit" disabled={!windowOpen || !text.trim() || sending}>{sending ? "Sending…" : <><Send size={14} /> Send</>}</Button>
            </form>
            {!windowOpen && <div className="bd-chat-foot"><div className="bd-notice" style={{ display: "flex", gap: 8, alignItems: "center" }}><ShieldAlert size={15} /> The 24-hour customer service window is closed. Use an approved template from Campaigns to contact this customer.</div></div>}
          </> : <div style={{ flex: 1, display: "grid", placeItems: "center" }}><EmptyState title="Select a conversation" description="Choose a customer from the list to view their message history." /></div>}
        </div>
      </section>
      {toast && <Toast message={toast} onClose={() => setToast("")} />}
    </>
  );
}
