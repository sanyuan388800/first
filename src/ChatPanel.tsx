import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { AuthUser, ChatMessage } from './types';

interface ChatPanelProps {
  user: AuthUser;
  open: boolean;
  onClose: () => void;
  onUnreadChange: (count: number) => void;
}

function formatMessageTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return date.toLocaleString('zh-CN', {
    ...(sameDay ? {} : { month: '2-digit', day: '2-digit' }),
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ChatPanel({ user, open, onClose, onUnreadChange }: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sendingRef = useRef(false);
  const openRef = useRef(open);
  const unreadRef = useRef(0);
  const onUnreadChangeRef = useRef(onUnreadChange);
  onUnreadChangeRef.current = onUnreadChange;

  function setUnread(next: number) {
    if (unreadRef.current === next) return;
    unreadRef.current = next;
    onUnreadChangeRef.current(next);
  }

  useEffect(() => {
    openRef.current = open;
    if (open) {
      setUnread(0);
      void refreshMessages(false);
    }
  }, [open]);

  async function refreshMessages(showSpinner = false) {
    if (showSpinner) setLoading(true);
    try {
      const result = await window.reminder.listMessages();
      if (!result.ok) {
        setError(result.error);
        setLoading(false);
        return;
      }
      setError('');
      setLoading(false);
      setMessages(result.messages);
      const latest = result.messages[result.messages.length - 1];
      if (openRef.current) {
        setUnread(0);
        if (latest && (!result.lastReadAt || latest.createdAt > result.lastReadAt)) {
          const marked = await window.reminder.markChatRead(latest.createdAt);
          if (!marked.ok) setSendError(marked.error);
        }
      } else {
        const unread = result.messages.filter(
          (message) =>
            message.senderUid !== user.uid &&
            (!result.lastReadAt || message.createdAt > result.lastReadAt),
        ).length;
        setUnread(unread);
      }
    } catch {
      setError('聊天室连接失败，请稍后重试');
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      if (cancelled) return;
      await refreshMessages(false);
    }
    void refreshMessages(true);
    const timer = setInterval(() => void poll(), 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [user.uid]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => textareaRef.current?.focus(), 50);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, open]);

  async function send() {
    const text = draft.trim();
    if (!text || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setSendError('');
    setDraft('');
    try {
      const result = await window.reminder.sendMessage(text);
      if (result.ok) {
        await refreshMessages(false);
      } else {
        setDraft((current) => (current ? current : text));
        setSendError(result.error);
      }
    } catch {
      setDraft((current) => (current ? current : text));
      setSendError('发送失败，请稍后重试');
    } finally {
      sendingRef.current = false;
      setSending(false);
      textareaRef.current?.focus();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await send();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  if (!open) return null;

  return (
    <div className="chat-backdrop" role="presentation" onClick={onClose}>
      <section
        className="chat-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chat-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="chat-head">
          <div>
            <h2 id="chat-title">聊天室</h2>
          </div>
          <button className="settings-close" type="button" onClick={onClose} aria-label="关闭聊天室">
            ×
          </button>
        </header>

        <div className="chat-messages" ref={listRef} aria-live="polite">
          {loading ? (
            <p className="chat-placeholder">正在读取聊天记录…</p>
          ) : error ? (
            <div className="chat-error">
              {error}
              <button type="button" onClick={() => void refreshMessages(true)}>重试</button>
            </div>
          ) : messages.length === 0 ? (
            <p className="chat-placeholder">还没有消息，发一句打个招呼吧。</p>
          ) : (
            messages.map((message) => {
              const mine = message.senderUid === user.uid;
              return (
                <div key={message.id} className={`chat-row ${mine ? 'mine' : ''}`}>
                  <div className="chat-meta">
                    <span className="chat-sender">{mine ? '我' : message.senderName || message.senderUsername || '成员'}</span>
                    <time>{formatMessageTime(message.createdAt)}</time>
                  </div>
                  <div className="chat-bubble">{message.text}</div>
                </div>
              );
            })
          )}
        </div>

        <form className="chat-composer" onSubmit={handleSubmit}>
          <textarea
            ref={textareaRef}
            rows={2}
            value={draft}
            maxLength={1000}
            placeholder="说点什么…（Enter 发送，Shift+Enter 换行）"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="输入聊天消息"
          />
          <button type="submit" disabled={sending || !draft.trim()}>
            {sending ? '发送中…' : '发送'}
          </button>
        </form>
        {sendError ? <div className="chat-send-error" role="alert">{sendError}</div> : null}
      </section>
    </div>
  );
}
