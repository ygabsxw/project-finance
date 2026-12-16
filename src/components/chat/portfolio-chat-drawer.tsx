"use client";

import { Loader2, RotateCcw, Send, Sparkles, Wrench, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  modelUsed?: string;
  toolsUsed?: string[];
}

const STARTER_PROMPTS = [
  "Quanto gastei por categoria neste mês?",
  "Como está minha alocação atual vs metas?",
  "Onde estou gastando mais nos últimos 3 meses?",
  "Qual o cenário atual da Selic e do Múltiplo de Mayer do Bitcoin?",
] as const;

const TOOL_LABELS: Record<string, string> = {
  getSpendingByCategory: "Gastos por Categoria",
  getPortfolioAllocation: "Alocação da Carteira",
  searchTransactions: "Busca de Transações",
  getMacroAndCryptoIndicators: "Macro & Cripto",
};

interface PortfolioChatDrawerProps {
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  hideFloatingButton?: boolean;
}

export function PortfolioChatDrawer({
  open: controlledOpen,
  onOpenChange,
  hideFloatingButton = false,
}: PortfolioChatDrawerProps = {}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(open) : next;
    if (onOpenChange) {
      onOpenChange(resolved);
    } else {
      setInternalOpen(resolved);
    }
  };
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [open, messages.length, isLoading]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isLoading) {
      return;
    }

    setErrorMessage(null);
    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: trimmed,
    };

    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInputValue("");
    setIsLoading(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messages: nextMessages.map((msg) => ({
            role: msg.role,
            content: msg.content,
          })),
        }),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as {
        reply?: string;
        modelUsed?: string;
        toolsUsed?: string[];
      };

      const assistantMessage: ChatMessage = {
        id: `assistant-${Date.now()}`,
        role: "assistant",
        content:
          data.reply ?? "Não foi possível obter resposta do assistente.",
        modelUsed: data.modelUsed,
        toolsUsed: data.toolsUsed ?? [],
      };

      setMessages((prev) => [...prev, assistantMessage]);
    } catch {
      setErrorMessage(
        "Não foi possível enviar a pergunta ao Chat IA. Tente novamente.",
      );
    } finally {
      setIsLoading(false);
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(inputValue);
  }

  function handleReset() {
    setMessages([]);
    setErrorMessage(null);
    setInputValue("");
  }

  return (
    <>
      {open ? (
        <section
          role="dialog"
          aria-label="Vault AI — Chat com a Carteira"
          className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)] pb-[max(1.25rem,env(safe-area-inset-bottom))] lg:inset-y-0 lg:right-0 lg:left-auto lg:z-40 lg:h-screen lg:w-full lg:max-w-md lg:border-l lg:pt-0 lg:pb-0 lg:shadow-2xl"
        >
          <div className="flex items-center justify-between border-b bg-card px-4 py-3.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-gold/30 bg-gold/10 text-gold">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold tracking-tight">
                  Vault AI
                </h2>
                <p className="text-[11px] text-muted-foreground">
                  Consultor financeiro com dados reais via SQL
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {messages.length > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8 text-muted-foreground hover:text-foreground"
                  onClick={handleReset}
                  title="Nova conversa"
                  aria-label="Reiniciar conversa"
                >
                  <RotateCcw className="h-4 w-4" />
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                onClick={() => setOpen(false)}
                aria-label="Fechar Vault AI"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.length === 0 ? (
              <div className="space-y-3">
                <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
                  Pergunte sobre gastos por categoria, busca em transações
                  sanitizadas, alocação vs metas ou termômetro macro e cripto.
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">
                    Sugestões rápidas
                  </p>
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void sendMessage(prompt)}
                      disabled={isLoading}
                      className="block w-full rounded-lg border bg-card px-3 py-2 text-left text-xs transition-colors hover:bg-muted disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={cn(
                  "flex flex-col gap-1.5",
                  msg.role === "user" ? "items-end" : "items-start",
                )}
              >
                <div
                  className={cn(
                    "max-w-[90%] whitespace-pre-wrap rounded-xl px-3.5 py-2.5 text-sm leading-relaxed",
                    msg.role === "user"
                      ? "bg-primary text-primary-foreground"
                      : "border bg-muted/50 text-foreground",
                  )}
                >
                  {msg.content}
                </div>

                {msg.role === "assistant" &&
                (msg.modelUsed ||
                  (msg.toolsUsed && msg.toolsUsed.length > 0)) ? (
                  <div className="flex flex-wrap items-center gap-1 px-1">
                    {msg.toolsUsed?.map((toolName) => (
                      <Badge
                        key={toolName}
                        variant="secondary"
                        className="gap-1 text-[10px] font-normal"
                      >
                        <Wrench className="h-2.5 w-2.5" />
                        {TOOL_LABELS[toolName] ?? toolName}
                      </Badge>
                    ))}
                    {msg.modelUsed ? (
                      <Badge
                        variant="outline"
                        className="text-[10px] font-normal text-muted-foreground"
                      >
                        {msg.modelUsed}
                      </Badge>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}

            {isLoading ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Consultando ferramentas e analisando...</span>
              </div>
            ) : null}

            {errorMessage ? (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {errorMessage}
              </div>
            ) : null}

            <div ref={bottomRef} />
          </div>

          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 border-t bg-background p-3"
          >
            <Input
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="Ex.: Quanto gastei com Delivery este mês?"
              disabled={isLoading}
              maxLength={1500}
              className="text-base sm:text-sm"
            />
            <Button
              type="submit"
              size="icon"
              disabled={isLoading || !inputValue.trim()}
              aria-label="Enviar pergunta"
            >
              <Send className="h-4 w-4" />
            </Button>
          </form>
        </section>
      ) : null}

      {/* Floating Launcher Button (only when not controlled by header) */}
      {!hideFloatingButton ? (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-label={open ? "Fechar Vault AI" : "Abrir Vault AI"}
          title={open ? "Fechar Vault AI" : "Vault AI"}
          className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-3.5 z-40 flex h-11 w-11 items-center justify-center rounded-full border border-gold/40 bg-card text-gold shadow-lg transition-all duration-150 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold active:scale-95 lg:bottom-6 lg:right-6 lg:h-12 lg:w-12"
        >
          {open ? <X className="h-5 w-5" /> : <Sparkles className="h-5 w-5" />}
        </button>
      ) : null}
    </>
  );
}
