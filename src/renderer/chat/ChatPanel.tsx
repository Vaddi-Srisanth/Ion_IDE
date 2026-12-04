import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatContextRef, ChatConversation, ChatConversationSummary, ChatMessage, ChatProviderStatus } from '../../shared/chat';
import MarkdownPreview from '../markdown/MarkdownPreview';
import { Icon } from '../icons';
import './chat.css';

type Bridge = typeof window.ion.chat;

export function ChatPanel({ bridge, availableContext, seedContext, onClose, onConfigureProvider }: {
  bridge: Bridge;
  availableContext: () => ChatContextRef[];
  seedContext?: ChatContextRef | null;
  onClose(): void;
  onConfigureProvider(): void;
}) {
  const [provider, setProvider] = useState<ChatProviderStatus | null>(null);
  const [summaries, setSummaries] = useState<ChatConversationSummary[]>([]);
  const [conversation, setConversation] = useState<ChatConversation | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState<{ id: string; text: string } | null>(null);
  const [attached, setAttached] = useState<ChatContextRef[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const refreshList = useCallback(() => void bridge.list().then(setSummaries), [bridge]);

  useEffect(() => {
    if (!seedContext) return;
    setAttached((current) => current.some((c) => c.kind === seedContext.kind && c.label === seedContext.label) ? current : [...current, seedContext]);
  }, [seedContext]);

  useEffect(() => {
    let live = true;
    void bridge.providerStatus().then((status) => { if (live) setProvider(status); });
    void bridge.list().then((list) => {
      if (!live) return;
      setSummaries(list);
      void (list[0] ? bridge.open(list[0].id) : bridge.start()).then((c) => { if (live && c) setConversation(c); });
    });
    return () => { live = false; };
  }, [bridge]);

  useEffect(() => bridge.onStream((event) => {
    setConversation((current) => {
      if (!current || event.conversationId !== current.id) return current;
      if (event.delta !== undefined) setStreaming((s) => ({ id: event.messageId, text: (s?.id === event.messageId ? s.text : '') + event.delta }));
      if (event.done || event.error) {
        setStreaming(null);
        void bridge.open(current.id).then((reloaded) => { if (reloaded) setConversation(reloaded); });
        refreshList();
      }
      return current;
    });
  }), [bridge, refreshList]);

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); }, [conversation?.messages.length, streaming?.text]);

  const startNew = async () => { const c = await bridge.start(); setConversation(c); setStreaming(null); refreshList(); };
  const openConversation = async (id: string) => { const c = await bridge.open(id); if (c) { setConversation(c); setStreaming(null); setShowHistory(false); } };

  const send = async () => {
    const prompt = input.trim();
    if (!prompt || !conversation || sending) return;
    setSending(true);
    const context = attached;
    setConversation((c) => c && ({ ...c, messages: [...c.messages,
      { id: 'local-user', role: 'user', content: prompt, createdAt: Date.now(), ...(context.length ? { context } : {}) } as ChatMessage] }));
    setInput(''); setAttached([]);
    try { await bridge.send({ conversationId: conversation.id, prompt, context }); }
    catch (reason) { setStreaming(null); void bridge.open(conversation.id).then((c) => { if (c) setConversation(c); }); void reason; }
    finally { setSending(false); }
  };

  const pickContext = () => {
    const available = availableContext();
    setAttached((current) => {
      const keys = new Set(current.map((c) => c.kind + c.label));
      return [...current, ...available.filter((c) => !keys.has(c.kind + c.label))];
    });
  };

  const messages = conversation?.messages ?? [];

  if (provider && !provider.configured) {
    return <aside className="chat-panel" data-testid="chat"><ChatHeader onClose={onClose} onNew={startNew} onHistory={() => setShowHistory((v) => !v)} model={undefined}/>
      <div className="chat-empty">
        <Icon name="bolt" size={26}/><h2>Connect an AI provider</h2>
        <p>Ion Chat uses your own OpenAI-compatible provider. Add a base URL, model and API key to start.</p>
        <button className="button primary" type="button" onClick={onConfigureProvider}>Open AI settings</button>
      </div>
    </aside>;
  }

  return <aside className="chat-panel" data-testid="chat">
    <ChatHeader onClose={onClose} onNew={startNew} onHistory={() => setShowHistory((v) => !v)} model={provider?.model}/>
    {showHistory && <div className="chat-history" role="menu">
      {summaries.length === 0 && <p className="chat-note">No conversations yet.</p>}
      {summaries.map((s) => (
        <div className={'chat-history-row' + (s.id === conversation?.id ? ' active' : '')} key={s.id}>
          <button type="button" className="chat-history-open" onClick={() => void openConversation(s.id)}>{s.title}</button>
          <button type="button" className="icon-button" aria-label="Delete conversation" onClick={() => void bridge.remove(s.id).then(() => { refreshList(); if (s.id === conversation?.id) void startNew(); })}><Icon name="trash" size={13}/></button>
        </div>
      ))}
    </div>}
    <div className="chat-messages" ref={scroller}>
      {messages.length === 0 && !streaming && <p className="chat-note">Ask about your code, an error, or a concept. Attach a selection or file for grounded answers.</p>}
      {messages.map((message) => (
        <MessageView key={message.id} message={message}
          streamingText={streaming?.id === message.id ? streaming.text : undefined}/>
      ))}
    </div>
    <div className="chat-composer">
      {attached.length > 0 && <div className="chat-chips">
        {attached.map((c, i) => <span className="chat-chip" key={i}>{c.label}<button type="button" aria-label={`Remove ${c.label}`} onClick={() => setAttached((a) => a.filter((_, j) => j !== i))}>×</button></span>)}
      </div>}
      <textarea className="chat-input" value={input} placeholder="Ask Ion…" aria-label="Message"
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }}/>
      <div className="chat-actions">
        <button type="button" className="button subtle" onClick={pickContext} title="Attach current selection or file">+ Context</button>
        {streaming
          ? <button type="button" className="button" onClick={() => conversation && void bridge.cancel(conversation.id)}>Stop</button>
          : <button type="button" className="button primary" disabled={!input.trim() || sending} onClick={() => void send()}>Send</button>}
      </div>
    </div>
  </aside>;
}

function ChatHeader({ onClose, onNew, onHistory, model }: { onClose(): void; onNew(): void; onHistory(): void; model?: string }) {
  return <header className="chat-head">
    <h1>Ion Chat{model ? <span className="chat-model">{model}</span> : null}</h1>
    <div className="chat-head-tools">
      <button type="button" className="icon-button" aria-label="Conversations" onClick={onHistory}><Icon name="clock" size={15}/></button>
      <button type="button" className="icon-button" aria-label="New chat" onClick={onNew}><Icon name="plus" size={15}/></button>
      <button type="button" className="icon-button" aria-label="Close Chat" onClick={onClose}><Icon name="x" size={15}/></button>
    </div>
  </header>;
}

function MessageView({ message, streamingText }: { message: ChatMessage; streamingText?: string }) {
  const isStreaming = streamingText !== undefined;
  const body = isStreaming ? streamingText : message.content;
  return <article className={'chat-message ' + message.role} data-testid={`chat-message-${message.role}`}>
    <div className="chat-role">{message.role === 'user' ? 'You' : 'Ion'}</div>
    {message.context && message.context.length > 0 && <div className="chat-msg-context">{message.context.map((c, i) => <span key={i} className="chat-chip readonly">{c.label}</span>)}</div>}
    {message.role === 'assistant' && !isStreaming && message.content
      ? <div className="chat-markdown"><MarkdownPreview source={message.content} path={null} onOpenEntry={() => {}}/></div>
      : <div className="chat-text">{body}{isStreaming && <span className="chat-caret"/>}</div>}
    {message.error && <p className="chat-error" role="alert">{message.error}</p>}
  </article>;
}
