import { describe, expect, it } from "vitest";

import type { Message } from "@/state/store";
import { projectChatItems, type ActivityGroupChatItem } from "./chat-items";

function message(
  id: string,
  at: number,
  overrides: Partial<Omit<Message, "id" | "at">> = {},
): Message {
  return { id, at, role: "bot", kind: "text", ...overrides };
}

function groupIds(item: ActivityGroupChatItem): string[] {
  return item.messages.map(({ id }) => id);
}

describe("projectChatItems", () => {
  it("groups consecutive and interleaved commentary and tools from one turn", () => {
    const messages = [
      message("user", 1, { role: "user", text: "Research this" }),
      message("thinking", 2, { kind: "activity", turnId: "turn-1", text: "I’ll check the docs." }),
      message("search", 3, {
        kind: "activity",
        turnId: "turn-1",
        tool: { name: "web_search", detail: "official docs" },
      }),
      message("reading", 4, { kind: "activity", turnId: "turn-1", text: "Reading the relevant result." }),
      message("fetch", 5, { kind: "activity", turnId: "turn-1", tool: { name: "open_url", ok: true } }),
      message("answer", 6, { turnId: "turn-1", text: "Here is what I found." }),
    ];

    const items = projectChatItems(messages);

    expect(items.map(({ kind }) => kind)).toEqual(["message", "activity-group", "message"]);
    const group = items[1] as ActivityGroupChatItem;
    expect(groupIds(group)).toEqual(["thinking", "search", "reading", "fetch"]);
    expect(group).toMatchObject({ key: "thinking", turnId: "turn-1", startAt: 2, endAt: 5 });
    expect(items[2]).toMatchObject({ kind: "message", message: { id: "answer" } });
  });

  it("retains provider turn timing after a single activity settles", () => {
    const messages = [
      message("search", 20_000, {
        kind: "activity",
        turnId: "turn-1",
        turnStartedAt: 1_000,
        completedAt: 31_000,
        tool: { name: "web_search", ok: true },
      }),
    ];

    expect(projectChatItems(messages)[0]).toMatchObject({
      kind: "activity-group",
      startAt: 1_000,
      endAt: 31_000,
    });
  });

  it("uses user messages as hard group boundaries", () => {
    const messages = [
      message("activity-a", 1, { kind: "activity", turnId: "same-turn", text: "First" }),
      message("user", 2, { role: "user", text: "One more thing" }),
      message("activity-b", 3, { kind: "activity", turnId: "same-turn", text: "Second" }),
    ];

    const items = projectChatItems(messages);

    expect(items.map(({ kind }) => kind)).toEqual(["activity-group", "message", "activity-group"]);
    expect(groupIds(items[0] as ActivityGroupChatItem)).toEqual(["activity-a"]);
    expect(groupIds(items[2] as ActivityGroupChatItem)).toEqual(["activity-b"]);
  });

  it("splits adjacent activity carrying different turn IDs", () => {
    const messages = [
      message("first", 1, { kind: "activity", turnId: "turn-a", tool: { name: "search" } }),
      message("second", 2, { kind: "activity", turnId: "turn-b", tool: { name: "read" } }),
      message("third", 3, { kind: "activity", turnId: "turn-b", text: "Checking it." }),
    ];

    const items = projectChatItems(messages);

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ kind: "activity-group", key: "first", turnId: "turn-a" });
    expect(items[1]).toMatchObject({ kind: "activity-group", key: "second", turnId: "turn-b" });
    expect(groupIds(items[1] as ActivityGroupChatItem)).toEqual(["second", "third"]);
  });

  it("folds legacy progress text but leaves the final answer visible", () => {
    const messages = [
      message("user", 1, { role: "user", text: "Find the release date" }),
      message("progress-a", 2, { text: "I’ll search for that." }),
      message("tool-a", 3, { kind: "activity", tool: { name: "web_search", ok: true } }),
      message("progress-b", 4, { text: "I found a likely source; I’ll verify it." }),
      message("tool-b", 5, { kind: "activity", tool: { name: "open_url", ok: true } }),
      message("final", 6, { text: "The release date is September 12." }),
    ];

    const items = projectChatItems(messages);

    expect(items.map(({ kind }) => kind)).toEqual(["message", "activity-group", "message"]);
    expect(groupIds(items[1] as ActivityGroupChatItem)).toEqual(["progress-a", "tool-a", "progress-b", "tool-b"]);
    expect(items[1]).toMatchObject({ key: "progress-a", startAt: 2, endAt: 5 });
    expect((items[1] as ActivityGroupChatItem).turnId).toBeUndefined();
    expect(items[2]).toMatchObject({ kind: "message", message: { id: "final" } });
  });

  it("leaves unrelated plain chat unchanged", () => {
    const messages = [
      message("greeting", 1, { text: "Hello!" }),
      message("user", 2, { role: "user", text: "Hello" }),
      message("answer-a", 3, { text: "How can I help?" }),
      message("answer-b", 4, { text: "I’m ready when you are." }),
    ];

    const items = projectChatItems(messages);

    expect(items.map(({ kind }) => kind)).toEqual(["message", "message", "message", "message"]);
    expect(items.map((item) => (item.kind === "message" ? item.message : null))).toEqual(messages);
    expect(items.map(({ key }) => key)).toEqual(["greeting", "user", "answer-a", "answer-b"]);
  });

  it("preserves options, screens, and final text while collecting turn activity", () => {
    const messages = [
      message("activity-a", 1, { kind: "activity", turnId: "turn-1", text: "Opening the page." }),
      message("options", 2, {
        kind: "options",
        turnId: "turn-1",
        card: { title: "Choose", subtitle: "Pick one", options: ["A", "B"] },
      }),
      message("screen", 3, { kind: "screen", turnId: "turn-1", png: "frame" }),
      message("activity-b", 4, { kind: "activity", turnId: "turn-1", tool: { name: "click", ok: true } }),
      message("answer", 5, { turnId: "turn-1", text: "Done." }),
    ];

    const items = projectChatItems(messages);

    expect(items.map(({ kind }) => kind)).toEqual(["activity-group", "message", "message", "message"]);
    expect(groupIds(items[0] as ActivityGroupChatItem)).toEqual(["activity-a", "activity-b"]);
    expect(
      items.slice(1).map((item) => (item.kind === "message" ? [item.message.id, item.message.kind] : null)),
    ).toEqual([
      ["options", "options"],
      ["screen", "screen"],
      ["answer", "text"],
    ]);
  });

  it("does not pull an earlier legacy answer across an option-card boundary", () => {
    const messages = [
      message("intro", 1, { text: "Here is the plan." }),
      message("options", 2, {
        kind: "options",
        card: { title: "Choose", subtitle: "Pick one", options: ["A", "B"] },
      }),
      message("progress", 3, { text: "I’ll research that now." }),
      message("search", 4, { kind: "activity", tool: { name: "web_search" } }),
      message("answer", 5, { text: "Here is the result." }),
    ];

    const items = projectChatItems(messages);

    expect(items.map(({ kind }) => kind)).toEqual(["message", "message", "activity-group", "message"]);
    expect(items[0]).toMatchObject({ kind: "message", message: { id: "intro" } });
    expect(groupIds(items[2] as ActivityGroupChatItem)).toEqual(["progress", "search"]);
  });
});
