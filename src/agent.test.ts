import { describe, expect, it } from "bun:test";
import { FetchMocker, MockServer } from "mentoss";
import OpenAI from "openai";
import { runAgent } from "./agent";

describe("runAgent", () => {
  it("returns the final answer from mocked OpenAI", async () => {
    const server = new MockServer("https://api.openai.com");
    server.post("/v1/responses", {
      status: 200,
      body: {
        id: "resp_test",
        created_at: 0,
        output: [
          {
            id: "call_1",
            type: "function_call",
            name: "final_answer",
            call_id: "call_1",
            arguments: { answer: "hi from agent" },
          },
        ],
        object: "response",
        model: "gpt-4o-mini",
        parallel_tool_calls: false,
        tool_choice: null,
        tools: [],
        temperature: null,
        top_p: null,
        error: null,
        incomplete_details: null,
        instructions: null,
        metadata: null,
        output_text: "",
      },
    });
    const mocker = new FetchMocker({ servers: [server] });
    const { fetch } = mocker;
    mocker.mockGlobal();

    const client = new OpenAI({ apiKey: "test", fetch, maxRetries: 0 });
    const result = await runAgent(
      client,
      [],
      async () => "prompt",
      () => ({}),
    );

    expect(result).toBe("hi from agent");
  });
});
