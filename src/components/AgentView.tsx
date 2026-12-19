import { useState, useRef, useEffect } from 'react';
import { Check, Send, Trash2 } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { formatDateDDMMYYYY, formatINR, type AgentProposal, type ChatMessageDTO } from '../shared/types';

interface Props {
  onDataChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const STARTER_QUESTIONS = [
  'What is due this week?',
  'How much do I spend on OTT every year?',
  'Which subscriptions should I cancel?',
  'What can I cook tonight?',
  'Do I already have paneer?',
  'Make my weekly shopping list',
  'How much did we spend in total this month?',
  'Is my Zepto Pass worth it?',
];

export function AgentView({ onDataChanged, onNotify }: Props) {
  const [messages, setMessages] = useState<ChatMessageDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState('');
  const [savingProposalId, setSavingProposalId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const loadHistory = async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/chat');
      const data = await res.json();
      if (res.ok) setMessages(data.messages || []);
    } catch {
      onNotify('Could not load chat history.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendMessage = async (textToSend?: string) => {
    const content = (textToSend ?? input).trim();
    if (!content || sending) return;
    setInput('');
    setSending(true);

    const tempUserMsg: ChatMessageDTO = {
      id: Date.now(),
      role: 'user',
      content,
      proposals: [],
      toolsUsed: [],
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);

    try {
      const res = await authFetch('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: content }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Agent could not reply.');
      setMessages((prev) => [...prev, data.message]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Agent error.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleConfirmProposal = async (messageId: number, proposal: AgentProposal) => {
    setSavingProposalId(proposal.id);
    try {
      if (proposal.kind === 'payment') {
        const p = proposal.payload as Record<string, unknown>;
        const res = await authFetch('/api/payments', {
          method: 'POST',
          body: JSON.stringify({
            name: String(p['name'] ?? ''),
            category: String(p['category'] ?? 'Other'),
            amount: Number(p['amount'] ?? 0),
            cycle: String(p['cycle'] ?? 'monthly'),
            nextDueDate: String(p['nextDueDate'] ?? ''),
            method: String(p['method'] ?? 'UPI autopay'),
            autoDebit: Boolean(p['autoDebit']),
            notes: p['notes'] ? String(p['notes']) : null,
          }),
        });
        if (!res.ok) throw new Error('Could not save payment.');
      } else {
        const items = proposal.payload as Array<Record<string, unknown>>;
        const res = await authFetch('/api/kitchen/items', {
          method: 'POST',
          body: JSON.stringify({ items, orderMeta: proposal.meta }),
        });
        if (!res.ok) throw new Error('Could not save kitchen items.');
      }
      await authFetch(`/api/chat/${messageId}/proposals/${proposal.id}/saved`, { method: 'POST' });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                proposals: m.proposals.map((pr) =>
                  pr.id === proposal.id ? { ...pr, saved: true } : pr,
                ),
              }
            : m,
        ),
      );
      await onDataChanged();
      onNotify('Saved to your household tracker.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save proposal.', 'error');
    } finally {
      setSavingProposalId(null);
    }
  };

  const handleClear = async () => {
    try {
      await authFetch('/api/chat', { method: 'DELETE' });
      setMessages([]);
      onNotify('Conversation cleared.');
    } catch {
      onNotify('Could not clear chat.', 'error');
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-12rem)] md:h-[calc(100vh-9.5rem)] min-h-[480px] bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-base font-semibold text-slate-900">Home Saver Agent</h1>
          <p className="text-xs text-slate-500">Reads your real bills, subscriptions, and kitchen stock</p>
        </div>
        {messages.length > 0 && (
          <button
            onClick={handleClear}
            className="min-h-[36px] px-3 py-1 rounded-lg text-xs text-slate-500 hover:text-red-700 hover:bg-red-50 flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        )}
      </div>

      {/* Messages area */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
        {loading ? (
          <div className="text-sm text-slate-500">Loading conversation...</div>
        ) : messages.length === 0 ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 max-w-xl">
              Ask anything about your upcoming bills, unused subscriptions, kitchen items, weekly shopping list, or monthly spend.
            </p>
            <div className="flex flex-wrap gap-2">
              {STARTER_QUESTIONS.map((q) => (
                <button
                  key={q}
                  onClick={() => sendMessage(q)}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-white hover:border-teal-700 text-xs font-medium text-slate-800 cursor-pointer transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div
                className={`max-w-[90%] sm:max-w-[78%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                  m.role === 'user'
                    ? 'bg-teal-700 text-white'
                    : 'bg-slate-50 border border-slate-200 text-slate-900'
                }`}
              >
                {m.content}
              </div>

              {m.toolsUsed && m.toolsUsed.length > 0 && (
                <p className="text-[11px] text-slate-400 mt-1">
                  Checked: {m.toolsUsed.join(', ')}
                </p>
              )}

              {m.proposals && m.proposals.length > 0 && (
                <div className="mt-2 space-y-2 w-full max-w-md">
                  {m.proposals.map((prop) => (
                    <div key={prop.id} className="border border-slate-200 rounded-xl p-4 bg-white space-y-2">
                      <p className="text-xs font-semibold text-slate-900">{prop.title}</p>
                      {prop.kind === 'payment' ? (
                        <p className="text-xs text-slate-600 tabular-nums">
                          {formatINR(Number((prop.payload as Record<string, unknown>)['amount'] ?? 0))} ·{' '}
                          {String((prop.payload as Record<string, unknown>)['cycle'] ?? 'monthly')} · Due{' '}
                          {formatDateDDMMYYYY(String((prop.payload as Record<string, unknown>)['nextDueDate'] ?? ''))}
                        </p>
                      ) : (
                        <ul className="text-xs text-slate-600 space-y-1">
                          {(prop.payload as Array<Record<string, unknown>>).map((it, idx) => (
                            <li key={idx}>
                              {String(it['name'])} — {String(it['qty'])} {String(it['unit'])} (
                              {formatINR(Number(it['price'] ?? 0))})
                            </li>
                          ))}
                        </ul>
                      )}
                      <button
                        disabled={Boolean(prop.saved) || savingProposalId === prop.id}
                        onClick={() => handleConfirmProposal(m.id, prop)}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:bg-emerald-700 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {prop.saved
                          ? 'Saved'
                          : savingProposalId === prop.id
                            ? 'Saving...'
                            : 'Save to tracker'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))
        )}

        {sending && (
          <div className="text-xs text-slate-500">Checking your household data...</div>
        )}
        <div ref={endRef} />
      </div>

      {/* Input form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage();
        }}
        className="p-3 sm:p-4 border-t border-slate-100 flex items-center gap-2 shrink-0 bg-white"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about bills, unused plans, kitchen items, or meal ideas..."
          className="flex-1 min-h-[44px] px-3.5 rounded-lg border border-slate-300 text-sm focus:border-teal-700 focus:ring-1 focus:ring-teal-700"
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          aria-label="Send message"
          className="min-h-[44px] min-w-[44px] px-4 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white flex items-center justify-center cursor-pointer"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
}
