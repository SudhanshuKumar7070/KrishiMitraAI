'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Bot,
  Loader2,
  MessageCircle,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  User,
  AlertTriangle,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { FormattedAdvisorMessage } from '@/components/FormattedAdvisorMessage';
import { cn } from '@/lib/utils';
import { apiClient } from '@/services/apiClient';

const uuidv4 = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
import type { Conversation, Message } from '@/types/conversation';

const MAX_HISTORY_MESSAGES = 20;

export function FarmAdvisorChat({
  farmId,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  farmId: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
  const setIsOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(isOpen) : next;
    if (controlledOpen === undefined) {
      setInternalOpen(resolved);
    }
    onOpenChange?.(resolved);
  };
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [inputValue, setInputValue] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Generate a unique idempotency key for each logical send operation
  const generateIdempotencyKey = useCallback(() => {
    return uuidv4();
  }, []);

  // Load conversations when farm context changes
  useEffect(() => {
    loadConversations();
  }, [farmId]);

  // Load messages when conversation changes
  useEffect(() => {
    if (currentConversationId) {
      loadMessages(currentConversationId);
    }
  }, [currentConversationId]);

  // Auto-scroll to newest message
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, isOpen]);

  // Close modal on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  // Load conversations
  async function loadConversations() {
    try {
      setIsLoading(true);
      setError(null);
      const res = await apiClient.get(`/farms/${farmId}/conversations`);
      const list: Conversation[] = Array.isArray(res.data?.data) ? res.data.data : [];
      setConversations(list);
      if (list.length > 0 && !currentConversationId) {
        setCurrentConversationId(list[0]._id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load conversations.');
    } finally {
      setIsLoading(false);
    }
  }

  // Load messages for a conversation
  async function loadMessages(conversationId: string) {
    setIsLoading(true);
    try {
      const res = await apiClient.get(
        `/farms/${farmId}/conversations/${conversationId}/messages`
      );
      setMessages(res.data?.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load messages.');
    } finally {
      setIsLoading(false);
    }
  }

  // Send a message
  async function handleSend(content: string, idempotencyKey: string | null) {
    if (!content.trim() || !currentConversationId) return;

    setSending(true);
    setError(null);

    // Use provided key or generate a new one
    const keyToUse = idempotencyKey || generateIdempotencyKey();

    try {
      const res = await apiClient.post(
        `/farms/${farmId}/conversations/${currentConversationId}/messages`,
        {
          content: content.trim(),
          idempotencyKey: keyToUse,
        }
      );

      const data = res.data;

      // Clear pending idempotency key on success so the next message gets a fresh key
      setPendingIdempotencyKey(null);

      // Add the new messages to state
      if (data?.data) {
        setMessages((prev) => {
          // Check if user message already exists (retry of a failed message)
          const existingIndex = prev.findIndex(
            (m) => m.idempotencyKey === keyToUse && m.role === 'user'
          );

          if (existingIndex >= 0) {
            const updated = [...prev];
            updated[existingIndex] = data.data.userMessage;
            if (data.data.assistantMessage) {
              updated.push(data.data.assistantMessage);
            }
            return updated;
          }

          // Add new messages
          const newMessages = [data.data.userMessage, data.data.assistantMessage].filter(
            (m): m is Message => m !== null
          );
          return [...prev, ...newMessages];
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
      // Preserve key so user can retry the failed message
      setPendingIdempotencyKey(keyToUse);
      // If generation failed, preserve the user message and allow retry
      if (currentConversationId && inputValue.trim()) {
        setMessages((prev) => {
          const alreadyExists = prev.find(
            (m) => m.role === 'user' && m.content === inputValue.trim()
          );
          if (!alreadyExists) {
            return [
              ...prev,
              {
                role: 'user',
                content: inputValue.trim(),
                idempotencyKey: keyToUse,
                generationStatus: 'failed' as const,
                _id: '',
                conversationId: currentConversationId,
                farmId: farmId,
                ownerId: '',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ];
          }
          return prev;
        });
      }
    } finally {
      setSending(false);
      setInputValue('');
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  }

  // Create new conversation
  async function handleCreateConversation() {
    setIsLoading(true);
    setError(null);

    try {
      const res = await apiClient.post(`/farms/${farmId}/conversations`, {
        title: 'New Farm Conversation',
      });

      const created: Conversation | undefined = res.data?.data;
      if (!created?._id) {
        throw new Error('Failed to create conversation');
      }

      setConversations((prev) => [created, ...prev]);
      setCurrentConversationId(created._id);
      setMessages([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create conversation.');
    } finally {
      setIsLoading(false);
    }
  }

  // Close conversation
  function handleCloseConversation() {
    setCurrentConversationId(null);
    setMessages([]);
  }

  // Refresh history
  async function refreshHistory() {
    if (currentConversationId) {
      loadMessages(currentConversationId);
    }
  }

  return (
    <>
      {!hideTrigger && (
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-label={isOpen ? 'Close Farm Advisor' : 'Open Farm Advisor'}
          aria-expanded={isOpen}
          className={cn(
            'fixed top-5 right-6 z-50 flex items-center gap-2 rounded-xl px-4 py-2 shadow-md border transition-all duration-300 ease-out',
            'hover:scale-105 active:scale-95 focus:outline-none focus:ring-2 focus:ring-brand-primary/40',
            isOpen
              ? 'bg-ink-primary text-white border-ink-primary'
              : 'bg-brand-primary text-white border-brand-primary/80 hover:bg-brand-primary/90'
          )}
        >
          <span
            className={cn(
              'inline-flex items-center justify-center transition-transform duration-300',
              isOpen ? 'rotate-90' : 'rotate-0'
            )}
          >
            {isOpen ? <X className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
          </span>
          <span className="text-xs font-semibold tracking-wide">
            {isOpen ? 'Close AI' : 'Farm AI'}
          </span>
        </button>
      )}

      {/* Backdrop */}
      <div
        onClick={() => setIsOpen(false)}
        aria-hidden="true"
        className={cn(
          'fixed inset-0 z-40 bg-black/35 backdrop-blur-[2px] transition-opacity duration-300',
          isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        )}
      />

      {/* Animated Modal */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Farm Advisor AI Chat"
        className={cn(
          'fixed top-20 right-6 left-4 sm:left-auto sm:w-[680px] max-w-[calc(100vw-2rem)] z-50',
          'max-h-[calc(100vh-6.5rem)] flex flex-col rounded-2xl border border-border-warm bg-white shadow-2xl overflow-hidden',
          'origin-top-right transition-all duration-300 ease-out',
          isOpen
            ? 'opacity-100 scale-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 scale-95 -translate-y-3 pointer-events-none'
        )}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border-warm bg-surface-muted/40 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-primary/10 text-brand-primary">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-ink-primary leading-tight">
                Krishimitra Farm Advisor
              </h3>
              <p className="text-[11px] text-ink-secondary">
                Grounded in your farm&apos;s soil, terrain &amp; crop data
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {currentConversationId && (
              <>
                <Badge variant="secondary" className="text-[11px]">
                  {messages.length} msgs
                </Badge>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title="New Conversation"
                  disabled={isLoading}
                  onClick={handleCreateConversation}
                  className="h-8 w-8"
                >
                  <Plus className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title="Refresh History"
                  disabled={isLoading}
                  onClick={refreshHistory}
                  className="h-8 w-8"
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', isLoading && 'animate-spin')} />
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title="Close Advisor"
              onClick={() => setIsOpen(false)}
              className="h-8 w-8"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Conversation Switcher (if multiple) */}
        {conversations.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-border-warm px-4 py-2 bg-surface-muted/20">
            {conversations.slice(0, 6).map((conv, idx) => (
              <button
                key={conv._id}
                type="button"
                onClick={() => {
                  setCurrentConversationId(conv._id);
                  setMessages([]);
                }}
                className={cn(
                  'shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
                  conv._id === currentConversationId
                    ? 'bg-brand-primary text-white'
                    : 'bg-white border border-border-warm text-ink-secondary hover:text-ink-primary'
                )}
              >
                {conv.title || `Chat ${idx + 1}`}
              </button>
            ))}
          </div>
        )}

        {/* Modal Body */}
        {!currentConversationId ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-primary/10 text-brand-primary">
              <MessageCircle className="h-6 w-6" />
            </div>
            <h4 className="text-base font-semibold text-ink-primary">
              Ask Your Farm Advisor
            </h4>
            <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-ink-secondary">
              Start a conversation to get permaculture, soil, and crop advice tailored to this farm&apos;s measurements.
            </p>
            <Button
              type="button"
              disabled={isLoading}
              onClick={handleCreateConversation}
              className="mt-4"
            >
              {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              <span>{isLoading ? 'Starting...' : 'Start New Conversation'}</span>
            </Button>
            {error && <p className="mt-3 text-xs text-red-700">{error}</p>}
          </div>
        ) : (
          <>
            {/* Scrollable Messages */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-4 bg-surface-muted/15">
              {messages.length === 0 && !isLoading ? (
                <div className="py-10 text-center text-xs text-ink-secondary">
                  Ask anything about your farm&apos;s soil moisture, slope, crops, or next steps.
                </div>
              ) : (
                messages.map((msg, index) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg._id || `${msg.role}-${index}`}
                      className={cn(
                        'flex items-start gap-2.5',
                        isUser ? 'justify-end' : 'justify-start'
                      )}
                    >
                      {!isUser && (
                        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-primary/10 text-brand-primary">
                          <Bot className="h-4 w-4" />
                        </div>
                      )}

                      <div
                        className={cn(
                          'max-w-[85%] rounded-2xl px-4 py-2.5 shadow-sm',
                          isUser
                            ? 'bg-brand-primary text-white rounded-tr-sm'
                            : 'bg-white border border-border-warm text-ink-primary rounded-tl-sm'
                        )}
                      >
                        {isUser ? (
                          <p className="text-sm leading-relaxed whitespace-pre-wrap">
                            {msg.content}
                          </p>
                        ) : (
                          <FormattedAdvisorMessage content={msg.content} />
                        )}

                        {msg.generationStatus === 'failed' && (
                          <p className="mt-1.5 flex items-center text-[11px] text-amber-200">
                            <AlertTriangle className="mr-1 h-3 w-3" />
                            Failed to generate response
                          </p>
                        )}
                      </div>

                      {isUser && (
                        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-primary/15 text-brand-primary">
                          <User className="h-4 w-4" />
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {sending && (
                <div className="flex items-start gap-2.5 justify-start">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-primary/10 text-brand-primary">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div className="rounded-2xl rounded-tl-sm border border-border-warm bg-white px-4 py-2.5 shadow-sm">
                    <div className="flex items-center gap-2 text-xs text-ink-secondary">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-primary" />
                      <span>Analyzing your farm data...</span>
                    </div>
                  </div>
                </div>
              )}

              {error && (
                <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span className="flex-1">{error}</span>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Input Bar */}
            <div className="border-t border-border-warm bg-white p-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSend(inputValue, null);
                }}
                className="flex items-center gap-2"
              >
                <Input
                  placeholder="Ask about your farm's soil, crops, or terrain..."
                  value={inputValue}
                  onChange={(e) => {
                    setInputValue(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={sending}
                  ref={inputRef}
                  className="flex-1"
                />
                <Button
                  type="submit"
                  size="icon"
                  disabled={sending || !inputValue.trim()}
                  title="Send message"
                >
                  {sending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                </Button>
              </form>
            </div>
          </>
        )}
      </div>
    </>
  );
}