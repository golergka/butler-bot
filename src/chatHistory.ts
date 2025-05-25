import type { ChatMessage } from "llamaindex";
import type OpenAI from "openai";

const chatHistories = new Map<number, OpenAI.Responses.ResponseInputItem[]>();

export async function getChatHistory(
  chatId: number,
): Promise<readonly OpenAI.Responses.ResponseInputItem[]> {
  return chatHistories.get(chatId) ?? [];
}

export async function pushChatHistory(
  chatId: number,
  ...messages: OpenAI.Responses.ResponseInputItem[]
): Promise<void> {
  const chatHistory = await getChatHistory(chatId);
  chatHistories.set(chatId, [...chatHistory, ...messages]);
}
