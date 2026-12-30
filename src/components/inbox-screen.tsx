"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, FileText, MessageCircle, RefreshCw, Search, Send, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeading, PageError, Toast, formatTime } from "@/components/ui";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { Select, SelectItem } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";

type Contact = { id: string; name: string; phone: string; email?: string | null; opted_in?: boolean; unsubscribed_at?: string | null };
type Conversation = { id: string; contact_id: string; unread_count: number; last_message_at: string | null; last_message_preview: string | null; contact: Contact | null };
type Message = { id: string; direction: "inbound" | "outbound"; message_type: string; body: string; status: string; created_at: string; wamid?: string | null; error_message?: string | null };
type InboxTemplate = { id: string; name: string; language: string; status: string; components: Array<{ type?: string; format?: string; text?: string }> };

function countTemplateVariables(template: InboxTemplate | undefined) {
  const body = template?.components?.find((component) => component.type === "BODY")?.text || "";
  const indexes = (body.match(/\{\{\s*\d+\s*\}\}/g) || []).map((value) => Number(value.replace(/[{}\s]/g, "")));
  return indexes.length ? Math.max(...indexes) : 0;
}

export function InboxScreen() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [lastInboundAt, setLastInboundAt] = useState<string | null>(null);
  const [serverClockOffset, setServerClockOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [listError, setListError] = useState("");
  const [conversationError, setConversationError] = useState("");
  const [sendError, setSendError] = useState("");
  const [toast, setToast] = useState("");
  const [templateMode, setTemplateMode] = useState(false);
  const [templates, setTemplates] = useState<InboxTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [templateParameters, setTemplateParameters] = useState<string[]>([]);
  const [templateConsentConfirmed, setTemplateConsentConfirmed] = useState(false);
  const [templateSending, setTemplateSending] = useState(false);
  const [templateError, setTemplateError] = useState("");
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const debouncedSearch = useDebouncedValue(search, 200);
  const bottomRef = useRef<HTMLDivElement>(null);
  const pollingRef = useRef(false);
  const sendingRef = useRef(false);
  const messageRequestRef = useRef(0);
  const messageAbortRef = useRef<AbortController | null>(null);
  const loadingConversationIdRef = useRef<string | null>(null);
  const loadedMessagesForRef = useRef<string | null>(null);
  const selectedIdRef = useRef(selectedId);

  useEffect(() => { selectedIdRef.current = selectedId; }, [selectedId]);

  const loadConversations = useCallback(async () => {
    try {
      const response = await fetch("/api/inbox", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load inbox.");
      setConversations(payload.conversations || []);
      if (!selectedIdRef.current && payload.conversations?.length) {
        const firstConversationId = payload.conversations[0].id;
        selectedIdRef.current = firstConversationId;
        setSelectedId(firstConversationId);
      }
      setListError("");
    } catch (err) { setListError(err instanceof Error ? err.message : "Inbox unavailable."); }
    finally { setLoading(false); }
  }, []);

  const loadMessages = useCallback(async (id: string) => {
    if (!id) {
      messageRequestRef.current += 1;
      messageAbortRef.current?.abort();
      messageAbortRef.current = null;
      loadingConversationIdRef.current = null;
      loadedMessagesForRef.current = null;
      setMessages([]);
      setLastInboundAt(null);
      setServerClockOffset(0);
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
      setMessages(persistedMessages);
      setLastInboundAt(payload.conversation?.lastInboundAt || null);
      const serverTimestamp = payload.serverNow ? new Date(payload.serverNow).getTime() : Number.NaN;
      if (Number.isFinite(serverTimestamp)) setServerClockOffset(serverTimestamp - Date.now());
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
        const activeConversationId = selectedIdRef.current;
        if (activeConversationId) await loadMessages(activeConversationId);
      } finally {
        pollingRef.current = false;
      }
    };
    const interval = window.setInterval(() => { void poll(); }, 12000);
    const onVisible = () => { if (document.visibilityState === "visible") void poll(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { window.clearInterval(interval); document.removeEventListener("visibilitychange", onVisible); };
  }, [loadConversations, loadMessages]);
  useEffect(() => { if (selectedId) void loadMessages(selectedId); }, [selectedId, loadMessages]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length, selectedId]);

  const visibleConversations = conversations.filter((conversation) => `${conversation.contact?.name || ""} ${conversation.contact?.phone || ""} ${conversation.last_message_preview || ""}`.toLowerCase().includes(debouncedSearch.toLowerCase()));
  const selectedConversation = conversations.find((conversation) => conversation.id === selectedId) || null;
  const contactOptedOut = Boolean(selectedConversation?.contact?.unsubscribed_at);
  const inboundAge = lastInboundAt ? (Date.now() + serverClockOffset) - new Date(lastInboundAt).getTime() : Number.POSITIVE_INFINITY;
  const windowOpen = Boolean(lastInboundAt && Number.isFinite(inboundAge) && inboundAge >= 0 && inboundAge < 24 * 60 * 60 * 1000);

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !text.trim()) return;
    if (contactOptedOut) {
      setSendError("This contact has opted out. Messaging is disabled until they provide fresh consent through your approved process.");
      return;
    }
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
      if (payload.outcome === "unknown" && !payload.message) {
        const unknownMessage: Message = { ...optimisticMessage, id: payload.messageId || `unknown-${Date.now()}`, wamid: payload.wamid || null, status: "unknown", error_message: payload.warning || "Send outcome unknown. Do not resend until verified." };
        setMessages((current) => current.map((message) => message.id === optimisticId ? unknownMessage : message));
        setToast("Send outcome unknown. Check WhatsApp Manager before trying again.");
        void loadConversations();
        return;
      }
      if (!payload.message) throw new Error("The server did not return a saved message record. Refresh the conversation before retrying.");
      setMessages((current) => current.map((message) => message.id === optimisticId ? payload.message : message));
      if (payload.message.status === "failed") {
        setText(messageText);
        setSendError(payload.message.error_message || "WhatsApp rejected the message. Review it and try again.");
      } else if (payload.message.status === "unknown") {
        setToast("Send outcome unknown. Check WhatsApp Manager before trying again.");
      } else {
        setToast("Message accepted by WhatsApp.");
      }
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

  const selectedTemplate = templates.find((template) => template.id === selectedTemplateId);
  const templateVariableCount = countTemplateVariables(selectedTemplate);

  async function openTemplateComposer() {
    setTemplateMode(true);
    setTemplateError("");
    setTemplateConsentConfirmed(false);
    if (templates.length) return;
    setTemplatesLoading(true);
    try {
      const response = await fetch("/api/templates", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not load approved templates.");
      const approved = (payload.templates || []).filter((template: InboxTemplate) => template.status === "APPROVED");
      setTemplates(approved);
      if (approved.length) {
        setSelectedTemplateId(approved[0].id);
        setTemplateParameters(Array.from({ length: countTemplateVariables(approved[0]) }, () => ""));
      }
    } catch (err) { setTemplateError(err instanceof Error ? err.message : "Could not load templates."); }
    finally { setTemplatesLoading(false); }
  }

  function chooseTemplate(id: string) {
    const template = templates.find((item) => item.id === id);
    setSelectedTemplateId(id);
    setTemplateParameters(Array.from({ length: countTemplateVariables(template) }, () => ""));
    setTemplateError("");
  }

  async function sendTemplateReply() {
    if (!selectedId || !selectedTemplateId || !templateConsentConfirmed) return;
    if (templateParameters.length !== templateVariableCount || templateParameters.some((value) => !value.trim())) {
      setTemplateError("Complete every template variable before sending."); return;
    }
    if (sendingRef.current) return;
    sendingRef.current = true;
    setTemplateSending(true); setTemplateError("");
    const conversationId = selectedId;
    const optimisticId = `optimistic-template-${Date.now()}`;
    const templateBody = selectedTemplate?.components?.find((component) => component.type === "BODY")?.text || selectedTemplate?.name || "Template message";
    const preview = templateBody.replace(/\{\{\s*(\d+)\s*\}\}/g, (_match, index: string) => templateParameters[Number(index) - 1] || "");
    const optimistic: Message = { id: optimisticId, direction: "outbound", message_type: "template", body: preview, status: "sending", created_at: new Date().toISOString() };
    setMessages((current) => [...current, optimistic]);
    try {
      const response = await fetch(`/api/inbox/${conversationId}/template-messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ templateId: selectedTemplateId, parameters: templateParameters, consentConfirmed: templateConsentConfirmed }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Template message could not be sent.");
      let confirmedFailure = false;
      if (payload.outcome === "unknown" && !payload.message) {
        const unknownMessage: Message = { ...optimistic, id: payload.messageId || `unknown-template-${Date.now()}`, wamid: payload.wamid || null, status: "unknown", error_message: payload.warning || "Send outcome unknown. Do not resend until verified." };
        setMessages((current) => current.map((message) => message.id === optimisticId ? unknownMessage : message));
        setToast("Template send outcome unknown. Check WhatsApp Manager before trying again.");
      } else if (payload.message) {
        setMessages((current) => current.map((message) => message.id === optimisticId ? payload.message : message));
        if (payload.message.status === "failed") {
          confirmedFailure = true;
          setTemplateError(payload.message.error_message || "WhatsApp rejected the template message. Review the error and try again.");
        } else if (payload.message.status === "unknown") setToast("Template send outcome unknown. Check WhatsApp Manager before trying again.");
        else setToast("Template accepted by WhatsApp.");
      } else {
        throw new Error("Server did not return the saved template-message record. Refresh before retrying.");
      }
      // Keep the composer open after a confirmed rejection so the agent can
      // correct the details or choose another template. Unknown outcomes stay
      // closed to avoid an accidental duplicate send.
      if (!confirmedFailure) {
        setTemplateMode(false);
        setTemplateConsentConfirmed(false);
        setTemplateParameters([]);
      }
      void loadConversations();
    } catch (err) {
      setMessages((current) => current.filter((message) => message.id !== optimisticId));
      setTemplateError(err instanceof Error ? err.message : "Template message could not be sent.");
    } finally {
      sendingRef.current = false; setTemplateSending(false);
      if (selectedIdRef.current && selectedIdRef.current !== conversationId) void loadMessages(selectedIdRef.current);
    }
  }

  const quickReplies = [
    "Thank you for contacting ACQ IAS. How may we assist you?",
    "Our team will get back to you shortly.",
    "Please share your name and preferred course so we can guide you.",
  ];

  return (
    <div className="bd-inbox-page">
      <PageHeading title="WhatsApp inbox" subtitle="Reply freely within 24 hours, or use an approved template when the window is closed." action={<Button variant="secondary" onClick={() => { void loadConversations(); if (selectedId) void loadMessages(selectedId); }} disabled={loading}><RefreshCw size={15} /> Refresh</Button>} />
      {(listError || conversationError) && <PageError message={listError || conversationError} onRetry={() => { void loadConversations(); if (selectedId) void loadMessages(selectedId); }} />}
      <section className={`bd-card bd-inbox-layout ${mobileChatOpen ? "has-mobile-chat-open" : ""}`}>
        <aside className="bd-inbox-list">
          <div className="bd-inbox-list-head"><div className="bd-card-title" style={{ marginBottom: 14 }}>Conversations <span style={{ color: "var(--bd-faint)", fontWeight: 500 }}>({conversations.length})</span></div><div className="bd-search-box" style={{ minWidth: 0 }}><Search /><input aria-label="Search conversations" placeholder="Search conversations" value={search} onChange={(event) => setSearch(event.target.value)} /></div></div>
          <div className="bd-inbox-threads">
            {loading ? <div className="bd-inbox-loading"><span /><span /><span /><span /></div> : visibleConversations.map((conversation) => <button type="button" key={conversation.id} className={`bd-thread ${selectedId === conversation.id ? "is-active" : ""}`} aria-pressed={selectedId === conversation.id} onClick={() => { setSelectedId(conversation.id); setMobileChatOpen(true); setTemplateMode(false); setTemplateError(""); }}>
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
            {windowOpen && !contactOptedOut && <div className="bd-quick-replies" aria-label="Quick replies">{quickReplies.map((reply) => <button type="button" key={reply} className="bd-quick-reply" onClick={() => { setText(reply); setSendError(""); }}>{reply.length > 43 ? `${reply.slice(0, 40)}…` : reply}</button>)}</div>}
            <form className="bd-chat-compose" onSubmit={sendMessage}>
              <Input className="bd-w-full" value={text} onChange={(value) => { setText(value); setSendError(""); }} placeholder={contactOptedOut ? "Contact opted out — messaging disabled" : windowOpen ? "Write a reply…" : "24-hour window closed — use a template"} isDisabled={!windowOpen || contactOptedOut || sending || templateSending} />
              <Button variant="secondary" type="button" onClick={() => { if (!templateMode) void openTemplateComposer(); else setTemplateMode(false); }} disabled={Boolean(selectedConversation.contact?.unsubscribed_at) || sending || templateSending} title={selectedConversation.contact?.unsubscribed_at ? "This contact has opted out" : !selectedConversation.contact?.opted_in ? "Templates can be previewed, but sending requires recorded consent" : "Send an approved WhatsApp template"}><FileText size={14} /> Template</Button>
              <Button type="submit" disabled={!windowOpen || contactOptedOut || !text.trim() || sending || templateSending}>{sending ? "Sending…" : <><Send size={14} /> Send</>}</Button>
            </form>
            {templateMode && <div className="bd-inbox-template-panel">
              <div className="bd-inbox-template-head"><div><strong>Send approved template</strong><div className="bd-field-hint">Used to start or resume a conversation outside the 24-hour reply window.</div></div><Button size="sm" variant="ghost" onClick={() => setTemplateMode(false)}>Close</Button></div>
              {templatesLoading ? <div className="bd-field-hint">Loading approved templates…</div> : !templates.length ? <div className="bd-notice">No approved templates found. Sync templates from the Templates page first.</div> : <>
                <label className="bd-field"><span className="bd-field-label">Approved template</span><Select selectedKey={selectedTemplateId} onSelectionChange={(value) => chooseTemplate(value || "")}><option value="">Choose a template</option>{templates.map((template) => <SelectItem id={template.id} key={template.id}>{template.name} · {template.language}</SelectItem>)}</Select></label>
                {templateParameters.map((value, index) => <label className="bd-field" key={`${selectedTemplateId}-${index}`}><span className="bd-field-label">Variable {`{{${index + 1}}}`}</span><Input className="bd-w-full" value={value} onChange={(nextValue) => setTemplateParameters((current) => current.map((item, itemIndex) => itemIndex === index ? nextValue : item))} placeholder={`Value for {{${index + 1}}}`} /></label>)}
                {selectedConversation.contact?.opted_in && !selectedConversation.contact?.unsubscribed_at ? (
                  <Checkbox isSelected={templateConsentConfirmed} onChange={setTemplateConsentConfirmed} size="sm">I confirm this contact's recorded permission covers this message.</Checkbox>
                ) : (
                  <div className="bd-notice" role="status">This contact does not have active recorded WhatsApp consent. You can review the template, but sending is disabled. Record valid permission in Contacts first. A message from the customer opens the 24-hour service window; it does not automatically grant marketing consent.</div>
                )}
                <div className="bd-inbox-template-actions"><Button onClick={() => void sendTemplateReply()} disabled={templateSending || !selectedConversation.contact?.opted_in || Boolean(selectedConversation.contact?.unsubscribed_at) || !selectedTemplateId || !templateConsentConfirmed || templateParameters.some((value) => !value.trim())}>{templateSending ? "Sending…" : <><Send size={14} /> Send template</>}</Button></div>
              </>}
              {templateError && <div className="bd-form-error" role="alert">{templateError}</div>}
            </div>}
            {contactOptedOut && <div className="bd-chat-foot"><div className="bd-notice" style={{ display: "flex", gap: 8, alignItems: "center" }}><ShieldAlert size={15} /> This contact opted out. Do not send messages unless fresh consent is recorded through your approved process.</div></div>}
            {!windowOpen && !contactOptedOut && <div className="bd-chat-foot"><div className="bd-notice" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><ShieldAlert size={15} /><span>{lastInboundAt ? <>The 24-hour reply window expired after the customer&apos;s last message on <strong>{new Date(lastInboundAt).toLocaleString()}</strong>. WhatsApp requires an approved template now. {selectedConversation.contact?.opted_in ? "This contact has recorded consent; choose Template above to continue." : "No active WhatsApp consent is recorded for this contact, so a marketing template cannot be sent."}</> : <>No inbound WhatsApp message is recorded for this conversation yet. The reply window cannot open until the customer messages your business. If they have messaged you, check that your Meta webhook is receiving and saving inbound messages.</>}</span></div></div>}
          </> : <div style={{ flex: 1, display: "grid", placeItems: "center" }}><EmptyState title="Select a conversation" description="Choose a customer from the list to view their message history." /></div>}
        </div>
      </section>
      {toast && <Toast message={toast} onClose={() => setToast("")} />}
    </div>
  );
}
