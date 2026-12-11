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

interface PortfolioChatDrawerProps {
  open: boolean;
  onClose: () => void;
}

const STARTER_PROMPTS = [
  "Quanto gastei por categoria neste mês?",
  "Como está minha alocação atual vs metas?",
  "Onde estou gastando mais com Delivery ou Assinaturas nos últimos 3 meses?",
  "Qual o cenário atual da Selic e do Múltiplo de Mayer do Bitcoin?",
] as const;

const TOOL_LABELS: Record<string, string> = {
  getSpendingByCategory: "Gastos por Categoria",
  getPortfolioAllocation: "Alocação da Carteira",
  searchTransactions: "Busca de Transações",
  getMacroAndCryptoIndicators: "Macro & Cripto",
};

export function PortfolioChatDrawer({
  open,
  onClose,
}: PortfolioChatDrawerProps) {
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
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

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

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Chat com a Carteira"
    >
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l bg-background shadow-2xl">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600/15 text-emerald-600 dark:text-emerald-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold">Chat com a Carteira</h2>
              <p className="text-[11px] text-muted-foreground">
                Dados reais sanitizados via SQL + Tool Calling
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {messages.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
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
              onClick={onClose}
              aria-label="Fechar Chat IA"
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
              (msg.modelUsed || (msg.toolsUsed && msg.toolsUsed.length > 0)) ? (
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
            className="text-sm"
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
      </aside>
    </div>
  );
}
