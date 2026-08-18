import { useEffect, useRef, useState } from 'react';

export default function Chat({ messages, onSend, disabled, placeholder }) {
  const [text, setText] = useState('');
  const scrollRef = useRef(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  function submit(e) {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    onSend(value);
    setText('');
  }

  return (
    <section className="panel chat">
      <header className="panel__head">
        <h2>Chat</h2>
      </header>
      <div className="chat__scroll" ref={scrollRef}>
        {messages.length === 0 && <p className="muted chat__empty">Say hello.</p>}
        {messages.map((m) => (
          <div key={m.id} className={`chat__msg chat__msg--${m.color}`}>
            {m.color === 'system' ? (
              <span className="chat__system">{m.text}</span>
            ) : (
              <>
                <span className="chat__from">{m.from}</span>
                <span className="chat__text">{m.text}</span>
              </>
            )}
          </div>
        ))}
      </div>
      <form className="chat__form" onSubmit={submit}>
        <input
          className="input"
          value={text}
          maxLength={500}
          disabled={disabled}
          placeholder={placeholder || 'Message…'}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn btn--sm" type="submit" disabled={disabled || !text.trim()}>
          Send
        </button>
      </form>
    </section>
  );
}
