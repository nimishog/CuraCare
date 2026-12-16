import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bot, RotateCcw, Send, Sparkles, User } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from './cn.js';
import { Badge } from './primitives.jsx';

/** columns: [{ key, header, render?(row), className? }] */
export function DataTable({ columns, rows, onRowClick, empty = 'Nothing to show', rowKey = 'id' }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-line text-xs tracking-wide text-muted uppercase">
            {columns.map((c) => (
              <th key={c.key} className={cn('px-4 py-3 font-medium', c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-4 py-10 text-center text-muted">
                {empty}
              </td>
            </tr>
          )}
          {rows.map((row) => (
            <tr
              key={row[rowKey]}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={cn('border-b border-line/60 last:border-0 transition-colors', onRowClick && 'cursor-pointer hover:bg-surface-2/70')}
            >
              {columns.map((c) => (
                <td key={c.key} className={cn('px-4 py-3 text-fg', c.className)}>
                  {c.render ? c.render(row) : row[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ageFrom(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  const now = new Date();
  let years = now.getFullYear() - d.getFullYear();
  if (now < new Date(now.getFullYear(), d.getMonth(), d.getDate())) years -= 1;
  return years;
}

export const formatDate = (d, opts = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  d ? new Date(d).toLocaleDateString(undefined, opts) : '—';

export const formatDateTime = (d) =>
  d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export function PatientCard({ patient, compact = false, action, className }) {
  const initials = patient.fullName.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const age = ageFrom(patient.dateOfBirth);
  return (
    <div className={cn('flex items-center gap-4 rounded-2xl border border-line bg-surface p-4', className)}>
      <span className={cn('grid shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-brand to-accent font-bold text-white', compact ? 'size-10 text-sm' : 'size-14 text-lg')}>
        {initials}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-fg">{patient.fullName}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
          <Badge>{patient.patientId}</Badge>
          {age !== null && <span>{age} yrs</span>}
          {patient.bloodType && <Badge tone="danger">{patient.bloodType}</Badge>}
          {!compact && patient.email && <span className="truncate">{patient.email}</span>}
        </div>
      </div>
      {action}
    </div>
  );
}

/** Six-box one-time code input with paste support. */
export function OtpInput({ value, onChange, length = 6, autoFocus = true, disabled }) {
  const refs = useRef([]);
  const digits = value.padEnd(length, ' ').slice(0, length).split('');

  const setAt = (i, d) => {
    const next = digits.slice();
    next[i] = d;
    onChange(next.join('').replace(/\s/g, ''));
  };

  return (
    <div className="flex justify-between gap-2" onPaste={(e) => {
      const text = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
      if (text) {
        e.preventDefault();
        onChange(text);
        refs.current[Math.min(text.length, length - 1)]?.focus();
      }
    }}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => (refs.current[i] = el)}
          value={d.trim()}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          aria-label={`Digit ${i + 1}`}
          maxLength={1}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(-1);
            setAt(i, v || ' ');
            if (v && i < length - 1) refs.current[i + 1]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !d.trim() && i > 0) refs.current[i - 1]?.focus();
          }}
          className="h-14 w-full rounded-xl border border-line bg-surface-2/60 text-center font-display text-2xl font-bold text-fg transition-colors focus:border-brand focus:bg-surface focus:outline-none focus:ring-4 focus:ring-brand/15"
        />
      ))}
    </div>
  );
}

/** Lightweight markdown: **bold**, line breaks and bullet lists. */
function MiniMarkdown({ text }) {
  return text.split('\n').map((line, i) => {
    const bullet = /^\s*[-*]\s+/.test(line);
    const parts = line.replace(/^\s*[-*]\s+/, '').split(/(\*\*[^*]+\*\*)/g);
    const content = parts.map((p, j) => (p.startsWith('**') ? <strong key={j}>{p.slice(2, -2)}</strong> : p));
    if (!line.trim()) return <div key={i} className="h-2" />;
    return bullet ? (
      <div key={i} className="flex gap-2"><span className="text-brand">•</span><span>{content}</span></div>
    ) : (
      <p key={i}>{content}</p>
    );
  });
}

/**
 * RAG chat panel. ask(message, history) -> { answer, sources }
 */
// A wait the server asks for that is too long to count down (e.g. a daily AI
// limit that resets at midnight): show its message instead of offering Retry.
const LONG_WAIT_SECONDS = 300;
const isLongWait = (err) => (err?.retryAfter ?? 0) > LONG_WAIT_SECONDS;

// Errors worth retrying: network down, rate limited, or the server/AI busy.
const isTransient = (err) =>
  !isLongWait(err) && (!err?.status || err.status === 429 || err.status === 408 || err.status >= 500);

function chatErrorText(err) {
  if (!err?.status) return "I couldn't reach the server. Check your connection.";
  if (isLongWait(err)) return err.message || 'The assistant is unavailable for now. Please try again later.';
  if (err.status === 429) return "You've asked a lot in a short time.";
  if (err.status >= 500) return "The assistant couldn't answer just now.";
  return err.message || "The assistant couldn't answer that.";
}

// Wait before the next attempt after `failures` failures in a row:
// the first retry is immediate, then 5 s, 10 s, 20 s, 40 s, capped at 60 s.
// The server's Retry-After wins when it asks for longer.
function chatBackoffSeconds(failures, retryAfter = 0) {
  const backoff = failures <= 1 ? 0 : Math.min(60, 5 * 2 ** (failures - 2));
  return Math.max(backoff, Math.min(retryAfter ?? 0, 120));
}

/**
 * Chat with an AI assistant. `ask(message, history)` returns { answer, sources }.
 * A failed answer offers Retry; repeated failures in a row make the chat wait
 * a little longer each time before it can be used again.
 */
export function ChatPanel({ ask, suggestions = [], intro, placeholder = 'Ask a question…', className }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState(0);
  const [waitUntil, setWaitUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const scroller = useRef(null);

  const waitSeconds = Math.max(0, Math.ceil((waitUntil - now) / 1000));
  const blocked = busy || waitSeconds > 0;

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  }, [messages, busy]);

  // Ticks the countdown while the chat is waiting after failures.
  useEffect(() => {
    if (waitUntil <= Date.now()) return undefined;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= waitUntil) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [waitUntil]);

  // History for the model: answered exchanges only (no failed questions or error text).
  const historyOf = (list) => list.filter((m) => !m.error && !m.failed).map(({ role, content }) => ({ role, content }));

  const run = async (message, history, userIndex) => {
    setBusy(true);
    try {
      const { answer, sources } = await ask(message, history);
      setFailures(0);
      setMessages((m) => [
        ...m.map((x, i) => (i === userIndex ? { ...x, failed: false } : x)),
        { role: 'assistant', content: answer, sources },
      ]);
    } catch (err) {
      const transient = isTransient(err);
      const count = transient ? failures + 1 : failures;
      const wait = transient ? chatBackoffSeconds(count, err?.retryAfter) : 0;
      setFailures(count);
      if (wait > 0) {
        setNow(Date.now());
        setWaitUntil(Date.now() + wait * 1000);
      }
      setMessages((m) => [
        ...m.map((x, i) => (i === userIndex ? { ...x, failed: true } : x)),
        { role: 'assistant', error: true, content: chatErrorText(err), retry: transient ? { message, history, userIndex } : null },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const send = (text) => {
    const message = (text ?? input).trim();
    if (!message || blocked) return;
    const history = historyOf(messages);
    // A new question replaces any unanswered error's Retry.
    const kept = messages.map((m) => (m.retry ? { ...m, retry: null } : m));
    setMessages([...kept, { role: 'user', content: message }]);
    setInput('');
    run(message, history, kept.length);
  };

  const retry = (index) => {
    const target = messages[index];
    if (!target?.retry || blocked) return;
    setMessages((m) => m.filter((_, i) => i !== index));
    run(target.retry.message, target.retry.history, target.retry.userIndex);
  };

  const lastIndex = messages.length - 1;

  return (
    <div className={cn('flex h-full min-h-[28rem] flex-col rounded-2xl border border-line bg-surface', className)}>
      <div ref={scroller} className="flex-1 space-y-4 overflow-y-auto p-5">
        {messages.length === 0 && (
          <div className="flex flex-col items-center gap-4 py-8 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-brand to-accent text-white">
              <Sparkles className="size-6" />
            </span>
            <p className="max-w-md text-sm text-muted">{intro}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {suggestions.map((s) => (
                <button key={s} onClick={() => send(s)} disabled={blocked} className="cursor-pointer rounded-full border border-line px-3 py-1.5 text-sm text-muted transition-colors hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-50">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        <AnimatePresence initial={false}>
          {messages.map((m, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className={cn('flex gap-3', m.role === 'user' && 'flex-row-reverse')}
            >
              <span className={cn('grid size-8 shrink-0 place-items-center rounded-xl', m.role === 'user' ? 'bg-surface-2 text-muted' : m.error ? 'bg-danger/10 text-danger' : 'bg-brand-soft text-brand')}>
                {m.role === 'user' ? <User className="size-4" /> : m.error ? <AlertTriangle className="size-4" /> : <Bot className="size-4" />}
              </span>
              <div
                role={m.error ? 'alert' : undefined}
                className={cn(
                  'max-w-[80%] space-y-1 rounded-2xl px-4 py-2.5 text-sm leading-relaxed',
                  m.role === 'user' ? 'bg-brand text-on-brand' : 'bg-surface-2 text-fg',
                  m.failed && 'opacity-70',
                  m.error && 'border border-danger/30 bg-danger/5',
                )}
              >
                <MiniMarkdown text={m.content} />
                {m.error && m.retry && (
                  <div className="flex flex-wrap items-center gap-3 pt-1.5">
                    <button
                      type="button"
                      onClick={() => retry(i)}
                      disabled={blocked}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RotateCcw className="size-3.5" /> Retry
                    </button>
                    {i === lastIndex && waitSeconds > 0 && (
                      <span className="text-xs text-muted" aria-live="polite">You can try again in {waitSeconds}s</span>
                    )}
                  </div>
                )}
                {m.sources?.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1 border-t border-line/60 pt-2">
                    {m.sources.map((s) => (
                      <Badge key={s.id} tone="brand">{s.id.startsWith('intake') ? 'Intake' : 'Visit'} · {s.date}</Badge>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
        {busy && (
          <div className="flex gap-3">
            <span className="grid size-8 place-items-center rounded-xl bg-brand-soft text-brand"><Bot className="size-4" /></span>
            <div className="flex items-center gap-1 rounded-2xl bg-surface-2 px-4 py-3">
              {[0, 1, 2].map((d) => (
                <motion.span key={d} className="size-1.5 rounded-full bg-muted" animate={{ opacity: [0.3, 1, 0.3] }} transition={{ duration: 1, repeat: Infinity, delay: d * 0.2 }} />
              ))}
            </div>
          </div>
        )}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex gap-2 border-t border-line p-3">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={waitSeconds > 0 ? `The assistant is unavailable. Try again in ${waitSeconds}s` : placeholder}
          maxLength={1000}
          className="h-11 flex-1 rounded-xl border border-line bg-surface-2/60 px-4 text-sm text-fg placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/15"
        />
        <button disabled={!input.trim() || blocked} className="grid size-11 cursor-pointer place-items-center rounded-xl bg-brand text-on-brand transition-opacity disabled:cursor-not-allowed disabled:opacity-40" aria-label={waitSeconds > 0 ? `Send (available in ${waitSeconds}s)` : 'Send'}>
          {waitSeconds > 0 ? <span className="text-xs font-semibold tabular-nums">{waitSeconds}</span> : <Send className="size-4" />}
        </button>
      </form>
    </div>
  );
}

/** Vertical timeline of medical records (citizen history, provider review). */
export function RecordTimeline({ records, emptyText = 'No visits recorded yet.' }) {
  if (!records.length) return <p className="py-6 text-center text-sm text-muted">{emptyText}</p>;
  return (
    <ol className="relative space-y-6 border-l border-line pl-6">
      {records.map((r, i) => (
        <motion.li
          key={r.id}
          initial={{ opacity: 0, x: -8 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: Math.min(i * 0.05, 0.4) }}
          className="relative"
        >
          <span className="absolute top-1.5 -left-[31px] size-3 rounded-full border-2 border-bg bg-brand" />
          <p className="text-xs font-medium tracking-wide text-muted uppercase">{formatDate(r.visitDate)}</p>
          <div className="mt-1.5 rounded-2xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="font-semibold text-fg">{r.diagnosis}</p>
              {r.hospital && <Badge>{r.hospital.name}</Badge>}
            </div>
            {r.doctor && <p className="mt-0.5 text-sm text-muted">Dr. {r.doctor.fullName} · {r.doctor.specialization}</p>}
            {r.treatment && <p className="mt-3 text-sm text-fg"><span className="text-muted">Treatment: </span>{r.treatment}</p>}
            {Array.isArray(r.prescription) && r.prescription.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {r.prescription.map((p, j) => (
                  <div key={j} className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 px-3 py-1.5 text-sm">
                    <span className="font-medium text-fg">{p.medicine}</span>
                    {p.dosage && <span className="text-muted">{p.dosage}</span>}
                    {p.timing && <Badge tone="brand">{p.timing}</Badge>}
                  </div>
                ))}
              </div>
            )}
            {r.notes && <p className="mt-3 text-sm text-muted">{r.notes}</p>}
          </div>
        </motion.li>
      ))}
    </ol>
  );
}
