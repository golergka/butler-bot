import type { ChatMessage } from "llamaindex";

const chatHistories = new Map<number, ChatMessage[]>();

export async function getChatHistory(
  chatId: number,
): Promise<readonly ChatMessage[]> {
  return chatHistories.get(chatId) ?? [];
}

export async function pushChatHistory(
  chatId: number,
  ...messages: ChatMessage[]
): Promise<void> {
  const chatHistory = await getChatHistory(chatId);
  chatHistories.set(chatId, [...chatHistory, ...messages]);
}
