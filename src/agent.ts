import type OpenAI from "openai";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

const FINAL_ANSWER = "final_answer";

const FinalAnswerParameters = z.object({
  answer: z.string(),
});

interface Tool<T, N extends string> {
  name: N;
  description: string;
  schema: z.ZodType<T>;
  call: (args: T) => Promise<string>;
}

export const tool = <S extends z.ZodType<unknown>, N extends string>(tool: {
  name: N;
  description: string;
  schema: S;
  call: (args: z.infer<S>) => Promise<string>;
}): Tool<z.infer<S>, N> => tool;

export type ToolsSchema<M extends Record<string, unknown>> = {
  [K in Extract<keyof M, string>]: Tool<M[K], K>;
};

export function toolsSchema<
  M extends Record<string, unknown>,
  T extends ToolsSchema<M>,
>(tools: T): T {
  return tools;
}

function convertToolsToOpenAI<M extends Record<string, unknown>>(
  tools: ToolsSchema<M>,
): OpenAI.Responses.FunctionTool[] {
  const result: OpenAI.Responses.FunctionTool[] = [];
  for (const key of Object.keys(tools) as Array<keyof typeof tools>) {
    const { name, description, schema } = tools[key];
    result.push({
      name: name,
      type: "function",
      parameters: zodToJsonSchema(schema, {
        $refStrategy: "none",
        basePath: ["components", "schemas"],
        name,
        definitions: {},
        target: "jsonSchema7",
        ...(description ? { description } : {}),
      }),
      strict: true,
      description,
    });
  }
  return result;
}

async function processToolCall<M extends Record<string, unknown>>(
  toolCall: OpenAI.Responses.ResponseFunctionToolCall,
  tools: ToolsSchema<M>,
): Promise<OpenAI.Responses.ResponseInputItem.FunctionCallOutput> {
  const formatOutput = (output: string) =>
    ({
      type: "function_call_output",
      call_id: toolCall.call_id,
      output,
    }) as const;

  const tool = tools[toolCall.name];
  if (!tool) {
    return formatOutput("Tool not found");
  }

  const parseResult = tool.schema.safeParse(toolCall.arguments);
  if (!parseResult.success) {
    return formatOutput(
      `Argument parsing failed:\n${z.prettifyError(parseResult.error)}`,
    );
  }

  try {
    const result = await tool.call(parseResult.data);
    return formatOutput(result);
  } catch (error) {
    return formatOutput(`Thrown exception:\n${error}`);
  }
}

async function processOutputItem<M extends Record<string, unknown>>(
  outputItem: OpenAI.Responses.ResponseOutputItem,
  tools: ToolsSchema<M>,
  addHistoryItem: (item: OpenAI.Responses.ResponseInputItem) => void,
): Promise<void> {
  if (outputItem.type !== "function_call") {
    return;
  }
  const toolResult = await processToolCall(outputItem, tools);
  addHistoryItem(toolResult);
}

export async function runAgent<M extends Record<string, unknown>>(
  client: OpenAI,
  history: readonly OpenAI.Responses.ResponseInputItem[],
  getPrompt: () => Promise<string>,
  getTools: () => ToolsSchema<M>,
): Promise<string> {
  const fullAgentHistory: OpenAI.Responses.ResponseInputItem[] = [
    ...history,
    {
      role: "developer",
      content:
        "you're an agent and your task is to answer the previous message." +
        "use plain-text messages to record all your reasoning steps." +
        "they will not have any effect and will not be sent to the user." +
        "use provided tools and reasoning to arrive at the final answer." +
        "when you are ready, send the final answer with " +
        FINAL_ANSWER +
        "tool." +
        "after a final answer is provided, all intermediate steps and tool calls after this message are discarded.",
    },
  ];

  let previousResponseId: string | null = null;
  /** History items added after latest previous response */
  let latestHistoryItems: OpenAI.Responses.ResponseInputItem[] = [];

  function addHistoryItem(item: OpenAI.Responses.ResponseInputItem) {
    latestHistoryItems.push(item);
    fullAgentHistory.push(item);
  }

  let finalAnswer: string | null = null;

  const finalAnswerTool = tool({
    name: FINAL_ANSWER,
    description:
      "delete all reasoning steps and return the final answer to the user.",
    schema: FinalAnswerParameters,
    call: async (args) => {
      finalAnswer = args.answer;
      return "Final answer received.";
    },
  });

  while (finalAnswer === null) {
    const basicToolsSchema = getTools();
    if (basicToolsSchema[FINAL_ANSWER]) {
      throw new Error(
        `Tool ${FINAL_ANSWER} already exists in tools schema. Please remove it.`,
      );
    }

    const toolsSchema = {
      ...basicToolsSchema,
      [FINAL_ANSWER]: finalAnswerTool,
    };

    const tools = convertToolsToOpenAI(toolsSchema);

    console.log("Tools: ");
    for (const tool of tools) {
      console.log(
        JSON.stringify(
          {
            name: tool.name,
            parameters: tool.parameters,
          },
          null,
          2,
        ),
      );
    }

    const response: OpenAI.Responses.Response = await client.responses.create({
      model: "gpt-4o-mini",
      instructions: await getPrompt(),
      previous_response_id: previousResponseId,
      input: previousResponseId ? latestHistoryItems : fullAgentHistory,
      tools,
    });
    previousResponseId = response.id;
    latestHistoryItems = [];

    for (const item of response.output) {
      addHistoryItem(item);
    }

    await Promise.all(
      response.output.map(async (output) =>
        processOutputItem(output, toolsSchema, addHistoryItem),
      ),
    );
  }

  return finalAnswer;
}
