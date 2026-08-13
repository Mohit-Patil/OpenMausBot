import type { Message } from "@/state/store";

export interface MessageChatItem {
  kind: "message";
  /** Stable React key inherited from the message. */
  key: string;
  message: Message;
}

export interface ActivityGroupChatItem {
  kind: "activity-group";
  /** Stable React key inherited from the first grouped message. */
  key: string;
  messages: Message[];
  /** Undefined for activity restored from transcripts written before turn IDs. */
  turnId?: string;
  startAt: number;
  endAt: number;
}

export type ChatItem = MessageChatItem | ActivityGroupChatItem;

function isAssistantActivity(message: Message): boolean {
  return message.role === "bot" && message.kind === "activity";
}

function activityGroup(messages: readonly Message[], indices: readonly number[], turnId?: string): ActivityGroupChatItem {
  const grouped = indices.map((index) => messages[index]);
  const first = grouped[0];

  return {
    kind: "activity-group",
    key: first.id,
    messages: grouped,
    ...(turnId === undefined ? {} : { turnId }),
    startAt: Math.min(...grouped.map((message) => message.turnStartedAt ?? message.at)),
    endAt: Math.max(...grouped.map((message) => message.completedAt ?? message.at)),
  };
}

/**
 * Projects the persisted transcript into display items without changing it.
 *
 * Modern activity is grouped by provider turn. For old transcripts, where a
 * user message is the only reliable turn boundary, assistant text followed by
 * more activity is treated as progress narration. Text after the last activity
 * remains a normal answer bubble.
 */
export function projectChatItems(messages: readonly Message[]): ChatItem[] {
  const groupsAt = new Map<number, ActivityGroupChatItem>();
  const groupedIndices = new Set<number>();

  const registerGroup = (indices: number[], turnId?: string) => {
    if (indices.length === 0) return;
    groupsAt.set(indices[0], activityGroup(messages, indices, turnId));
    for (const index of indices) groupedIndices.add(index);
  };

  const projectAssistantSegment = (start: number, end: number) => {
    if (start >= end) return;

    let hasTurnIds = false;
    for (let index = start; index < end; index += 1) {
      if (messages[index].turnId !== undefined) {
        hasTurnIds = true;
        break;
      }
    }

    if (hasTurnIds) {
      const indicesByTurn = new Map<string, number[]>();
      const unscopedIndices: number[] = [];

      for (let index = start; index < end; index += 1) {
        const message = messages[index];
        if (!isAssistantActivity(message)) continue;

        if (message.turnId === undefined) {
          unscopedIndices.push(index);
          continue;
        }

        const indices = indicesByTurn.get(message.turnId);
        if (indices) indices.push(index);
        else indicesByTurn.set(message.turnId, [index]);
      }

      for (const [turnId, indices] of indicesByTurn) registerGroup(indices, turnId);
      // Mixed saved transcripts can contain activity written just before the
      // server began attaching turn IDs. Keep that activity compact too, but
      // do not apply the legacy text heuristic across a modern turn.
      registerGroup(unscopedIndices);
      return;
    }

    // A legacy transcript can contain more than one assistant turn before the
    // next user message (for example: answer → option card → answer). Treat
    // options and screen captures as hard sub-boundaries so activity stays in
    // the part of the conversation where it originally appeared.
    let chunkStart = start;
    for (let cursor = start; cursor <= end; cursor += 1) {
      const boundary = cursor === end || messages[cursor].kind === "options" || messages[cursor].kind === "screen";
      if (!boundary) continue;

      let lastActivity = -1;
      for (let index = cursor - 1; index >= chunkStart; index -= 1) {
        if (isAssistantActivity(messages[index])) {
          lastActivity = index;
          break;
        }
      }
      if (lastActivity !== -1) {
        const legacyIndices: number[] = [];
        for (let index = chunkStart; index < cursor; index += 1) {
          const message = messages[index];
          if (
            isAssistantActivity(message) ||
            (index < lastActivity && message.role === "bot" && message.kind === "text")
          ) {
            legacyIndices.push(index);
          }
        }
        registerGroup(legacyIndices);
      }
      chunkStart = cursor + 1;
    }
  };

  let segmentStart = 0;
  for (let index = 0; index <= messages.length; index += 1) {
    if (index === messages.length || messages[index].role === "user") {
      projectAssistantSegment(segmentStart, index);
      segmentStart = index + 1;
    }
  }

  const items: ChatItem[] = [];
  for (let index = 0; index < messages.length; index += 1) {
    const group = groupsAt.get(index);
    if (group) {
      items.push(group);
      continue;
    }
    if (groupedIndices.has(index)) continue;

    const message = messages[index];
    items.push({ kind: "message", key: message.id, message });
  }
  return items;
}
