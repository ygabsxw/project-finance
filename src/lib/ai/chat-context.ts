import { z } from "zod";
import { AI_PROVIDERS } from "./purposes";

export const MAX_CHAT_MESSAGES = 20;
export const MAX_CHAT_MESSAGE_LENGTH = 2_000;
export const MAX_CHAT_CONTEXT_LENGTH = 12_000;

const chatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(MAX_CHAT_MESSAGE_LENGTH),
});

export type ChatContextMessage = z.infer<typeof chatMessageSchema>;

export const chatRequestSchema = z.object({
  provider: z.enum(AI_PROVIDERS),
  messages: z.array(chatMessageSchema).min(1).max(MAX_CHAT_MESSAGES),
}).refine(
  ({ messages }) =>
    messages.at(-1)?.role === "user" &&
    messages.reduce((total, message) => total + message.content.length, 0) <=
      MAX_CHAT_CONTEXT_LENGTH,
  { message: "A conversa excede os limites de contexto." },
);

export function limitChatContext(history: readonly ChatContextMessage[]): ChatContextMessage[] {
  const selected: ChatContextMessage[] = [];
  let remaining = MAX_CHAT_CONTEXT_LENGTH;

  for (const message of history.slice(-MAX_CHAT_MESSAGES).reverse()) {
    const content = message.content.trim().slice(0, Math.min(MAX_CHAT_MESSAGE_LENGTH, remaining));
    if (!content) break;
    selected.push({ role: message.role, content });
    remaining -= content.length;
  }

  while (selected.at(-1)?.role === "assistant") selected.pop();
  return selected.reverse();
}
