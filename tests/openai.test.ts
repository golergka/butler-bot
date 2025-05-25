import { describe, expect, it } from "bun:test";
import { FetchMocker, MockServer } from "mentoss";
import OpenAI from "openai";
import { runAgent, toolsSchema } from "../src/agent";

describe("runAgent", () => {
  it("returns final answer from mocked OpenAI responses", async () => {
    const server = new MockServer("https://api.openai.com/v1");
    server.post("/responses", {
      status: 200,
      body: {
        id: "resp_test",
        object: "response",
        created_at: 0,
        model: "gpt-4o-mini",
        tool_choice: "auto",
        parallel_tool_calls: false,
        temperature: null,
        tools: [],
        output: [
          {
            type: "function_call",
            call_id: "1",
            name: "final_answer",
            arguments: { answer: "hi from agent" },
          },
        ],
      },
    });

    const mocker = new FetchMocker({ servers: [server] });
    const { fetch } = mocker;
    mocker.mockGlobal();
    const client = new OpenAI({ apiKey: "test", fetch });

    const result = await runAgent(
      client,
      [],
      async () => "Say hi",
      () => toolsSchema({}),
    );

    expect(result).toBe("hi from agent");
  });
});
