import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatBridge, ChatContextRef, ChatConversation, ChatMessage, ChatProviderStatus } from '../../shared/chat';
import MarkdownPreview from '../markdown/MarkdownPreview';
import { Icon } from '../icons';

/**
 * The AI Tutor, embedded directly in the left pane of the Learn workspace. It is
 * a real conversation over the user's configured provider (the same encrypted
 * ProviderVault as Ion Chat) — grounded in the current concept — not a redirect
 * to a separate drawer. Streaming, cancellation and Markdown mirror Ion Chat.
 */
export default function LearnTutor({ chat, conceptTitle, conceptText, onConfigureProvider }: {
  chat: ChatBridge;
  conceptTitle: string;
  conceptText: string;
  onConfigureProvider(): void;
}) {
  const [provider, setProvider] = useState<ChatProviderStatus | null>(null);
  const [conversation, setConversation] = useState<ChatConversation | null>(null);
  const [streaming, setStreaming] = useState<{ id: string; text: string } | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const conceptRef = useRef({ conceptTitle, conceptText });
  conceptRef.current = { conceptTitle, conceptText };

  useEffect(() => {
    let live = true;
    void chat.providerStatus().then((s) => { if (live) setProvider(s); });
    return () => { live = false; };
  }, [chat]);

  useEffect(() => chat.onStream((event) => {
    if (!conversation || event.conversationId !== conversation.id) return;
    if (event.delta !== undefined) setStreaming((s) => ({ id: event.messageId, text: (s?.id === event.messageId ? s.text : '') + event.delta }));
    if (event.done || event.error) {
      setStreaming(null);
      void chat.open(conversation.id).then((reloaded) => { if (reloaded) setConversation(reloaded); });
    }
  }), [chat, conversation]);

  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight }); },
    [conversation?.messages.length, streaming?.text]);

  const conceptContext = useCallback((): ChatContextRef => ({
    kind: 'concept', label: conceptRef.current.conceptTitle,
    text: ('Concept: ' + conceptRef.current.conceptTitle + '\n\n' + conceptRef.current.conceptText).slice(0, 4000),
  }), []);

  const ask = useCallback(async (prompt: string) => {
    if (!prompt.trim() || sending) return;
    setSending(true);
    try {
      let convo = conversation;
      if (!convo) { convo = await chat.start(); setConversation(convo); }
      const context = [conceptContext()];
      setConversation((c) => (c ?? convo) && ({ ...(c ?? convo!), messages: [...(c ?? convo!).messages,
        { id: 'local-user-' + Date.now(), role: 'user', content: prompt, createdAt: Date.now(), context } as ChatMessage] }));
      await chat.send({ conversationId: convo.id, prompt, context });
    } catch { void chat.open(conversation?.id ?? '').then((c) => { if (c) setConversation(c); }); }
    finally { setSending(false); }
  }, [chat, conversation, conceptContext, sending]);

  const submit = () => { const p = input.trim(); if (!p) return; setInput(''); void ask(p); };

  if (provider && !provider.configured) {
    return <div className="learn-tutor-inner">
      <p className="learn-tutor-intro">The AI Tutor explains concepts, gives hints and reasons about your own code — right here, grounded in <strong>{conceptTitle}</strong>.</p>
      <div className="learn-tutor-connect">
        <Icon name="bolt" size={22}/>
        <p>Connect your OpenAI-compatible provider to turn on the Tutor.</p>
        <button className="button primary" type="button" onClick={onConfigureProvider}>Open AI settings</button>
      </div>
    </div>;
  }

  const messages = conversation?.messages ?? [];
  const busy = sending || streaming !== null;

  return <div className="learn-tutor-inner">
    <div className="learn-tutor-thread" ref={scroller}>
      {messages.length === 0 && !streaming
        ? <div className="learn-tutor-welcome">
            <p className="learn-tutor-intro">Ask the AI Tutor about <strong>{conceptTitle}</strong> — it answers here, grounded in this concept.</p>
            <div className="learn-tutor-suggests">
              <button type="button" className="button subtle" disabled={busy} onClick={() => void ask(`Explain "${conceptTitle}" simply, with a tiny example.`)}>Explain this concept</button>
              <button type="button" className="button subtle" disabled={busy} onClick={() => void ask(`Give me one hint for the exercise on "${conceptTitle}" without giving the full answer.`)}>Give me a hint</button>
              <button type="button" className="button subtle" disabled={busy} onClick={() => void ask(`Ask me one short question to check my understanding of "${conceptTitle}", then wait for my answer.`)}>Quiz me</button>
            </div>
          </div>
        : messages.map((m) => <TutorMessage key={m.id} message={m} streamingText={streaming?.id === m.id ? streaming.text : undefined}/>)}
    </div>
    <div className="learn-tutor-composer">
      <textarea className="learn-tutor-input" value={input} placeholder={`Ask about ${conceptTitle}…`} aria-label="Ask the Tutor"
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }}/>
      {streaming
        ? <button type="button" className="button" onClick={() => conversation && void chat.cancel(conversation.id)}>Stop</button>
        : <button type="button" className="button primary" disabled={!input.trim() || sending} onClick={submit}>Ask ⌘↵</button>}
    </div>
  </div>;
}

function TutorMessage({ message, streamingText }: { message: ChatMessage; streamingText?: string }) {
  const isStreaming = streamingText !== undefined;
  const body = isStreaming ? streamingText : message.content;
  return <article className={'learn-tutor-msg ' + message.role}>
    <div className="learn-tutor-role">{message.role === 'user' ? 'You' : 'Tutor'}</div>
    {message.role === 'assistant' && !isStreaming && message.content
      ? <div className="learn-tutor-markdown"><MarkdownPreview source={message.content} path={null} onOpenEntry={() => {}}/></div>
      : <div className="learn-tutor-text">{body}{isStreaming && <span className="chat-caret"/>}</div>}
    {message.error && <p className="learn-tutor-error" role="alert">{message.error}</p>}
  </article>;
}
