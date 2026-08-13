import { afterEach, describe, expect, it, vi } from "vitest";

import { recordEvents } from "../testing/events.ts";
import { BoxAgentDriver } from "./boxagent.ts";

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

describe("BoxAgentDriver activity phases", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("moves prose before a tool into commentary and keeps the result final", async () => {
    let servedEvents = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/boxes/box-1/prompt") && init?.method === "POST") {
          return jsonResponse({ prompt: { id: "prompt-1" } });
        }
        if (url.endsWith("/boxes/box-1/events")) {
          if (servedEvents) return jsonResponse({ events: [] });
          servedEvents = true;
          return jsonResponse({
            events: [
              { id: "message-1", type: "assistant_message", text: "I’ll inspect the page." },
              { id: "tool-1", type: "browser", title: "Open page" },
            ],
          });
        }
        if (url.endsWith("/boxes/box-1/prompts/prompt-1")) {
          return jsonResponse({ prompt: { status: "completed", result: "The page is ready." } });
        }
        throw new Error(`unexpected request: ${init?.method ?? "GET"} ${url}`);
      }),
    );

    const instance = await BoxAgentDriver.create({
      instanceId: "box-test",
      displayName: "Computer",
      environment: { BOX_TOKEN: "test-token" },
      enabled: true,
      config: { pollMs: 1 },
    });
    const recorder = recordEvents(instance.adapter);

    await instance.adapter.sendTurn({
      threadId: "thread-1",
      text: "Inspect this",
      integrations: { computer: { boxId: "box-1", token: "test-token" } },
    });
    await recorder.until((event) => event.type === "turn.completed");

    const assistantText = recorder.events.filter(
      (event) => event.type === "item.completed" && event.itemType === "assistant_text",
    );
    expect(assistantText).toMatchObject([
      { text: "I’ll inspect the page.", phase: "commentary" },
      { text: "The page is ready.", phase: "final_answer" },
    ]);
    expect(recorder.events.find((event) => event.type === "item.started")).toMatchObject({
      itemType: "tool",
      title: "Open page",
    });

    recorder.stop();
    await instance.dispose();
  });
});
