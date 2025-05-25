import { Bot } from "grammy";
import type { Message } from "grammy/types";
import OpenAI from "openai";
import { runAgent } from "./agent";
import beancounterAgent, { type BeanSchema } from "./beancounterAgent";
import { getChatHistory, pushChatHistory } from "./chatHistory";
import config from "./config";

// TODO
// On every new query, make the model go through a decision tree — what is the
// user's goal now. Going down this decision tree might require a few round-trips
// down a special questionnaire, we will need to update it according to real
// usage patterns. However, after the intent of the user's query is clear, we
// will provide clear instructions to the model, exact steps it process it needs
// to follow in order to proceed.
//
// We cannot ask the model this for every message from the user probably? So
// I think that we might update it no often than once every n seconds, and may
// be give the model itself call a tool to signify that a re-evaluation of user'
// s goals and current scenario is needed.
//
// When model is given a scenario, it is moving along a route and can be given
// tools to proceed along this route, or probably move up the decision chain,
// if this route has pre-defined steps, which need or may not need clarifying
// something from the user.
//
// This way, state of the "current step of the conversation" in "employee
// instruction" sense is completely decoupled from "what agent is doing, using
// tools, answering user" kind of state, and allows the model to progress along
// the first regardless of how it behaves along the second. This significantly
// reduces complexity of managing all the state neccessary for an LLM agent.

const tgBot = new Bot(config.telegrabBotToken);

const msgCache = new Map<number, Message[]>();
const promiseCache = new Map<number, Promise<void>>();

function tgToChatMessage(
  tgMessage: Message,
): OpenAI.Responses.ResponseInputItem {
  const contentLines = [];
  if (tgMessage.caption) {
    contentLines.push(tgMessage.caption);
  }
  if (tgMessage.text) {
    contentLines.push(tgMessage.text);
  } else {
    contentLines.push("(no text)");
  }

  if (
    tgMessage.from?.first_name ||
    tgMessage.from?.last_name ||
    tgMessage.from?.username
  ) {
    const fromLine = ["From:"];
    if (tgMessage.from?.first_name) {
      fromLine.push(tgMessage.from.first_name);
    }
    if (tgMessage.from?.last_name) {
      fromLine.push(tgMessage.from.last_name);
    }
    if (tgMessage.from?.username) {
      fromLine.push(`@${tgMessage.from.username}`);
    }
    contentLines.push(fromLine.join(" "));
  }

  contentLines.push(
    `Date: ${new Date(tgMessage.date * 1000).toLocaleString("en-US")}`,
  );

  return {
    content: contentLines.join("\n"),
    role: "user",
  };
}

async function answerMessages(chatId: number, messages: Message[]) {
  await pushChatHistory(chatId, ...messages.map(tgToChatMessage));

  const agentHistory = await getChatHistory(chatId);
  console.log("chatHistory", agentHistory);

  const client = new OpenAI();

  const res = await runAgent<BeanSchema>(
    client,
    agentHistory,
    beancounterAgent.getPrompt,
    beancounterAgent.getTools,
  );

  console.log("res", res);

  pushChatHistory(chatId, {
    content: res,
    role: "assistant",
  });

  void tgBot.api.sendMessage(chatId, res);
}

function tryAnswerMessages(chatId: number) {
  const cache = msgCache.get(chatId);
  if (!cache) return;

  const promise = promiseCache.get(chatId);
  if (promise) return;

  msgCache.delete(chatId);
  const newPromise = answerMessages(chatId, cache)
    .catch((err) => {
      console.error(`Error while sending message to chat ${chatId}:`, err);
    })
    .finally(() => {
      promiseCache.delete(chatId);
      tryAnswerMessages(chatId);
    });

  promiseCache.set(chatId, newPromise);
}

tgBot.on("message:text", async (ctx) => {
  const chatId = ctx.chat.id;
  let cache = msgCache.get(chatId);
  if (!cache) {
    cache = [];
    msgCache.set(chatId, cache);
  }
  msgCache.set(chatId, [...cache, ctx.message]);
  tryAnswerMessages(chatId);
});

await tgBot.start();
