import { useEffect, useId, useMemo, useState, type ComponentType } from "react";
import {
  BotMessageSquare,
  Check,
  ChevronDown,
  CircleAlert,
  FilePenLine,
  Globe2,
  Loader2,
  Monitor,
  Search,
  Terminal,
  Users,
  Wrench,
} from "lucide-react";
import type { ActiveTurn, LiveCommentary, Message } from "@/state/store";
import { ChatMarkdown } from "./ChatMarkdown";
import { cn } from "@/lib/cn";

type Icon = ComponentType<{ size?: number; className?: string }>;

interface ToolPresentation {
  Icon: Icon;
  live: string;
  done: string;
  detail?: string;
}

function humanize(value: string): string {
  const leaf = value.split("__").filter(Boolean).at(-1) ?? value;
  const words = leaf
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._/-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : "Tool";
}

function toolPresentation(rawName: string, suppliedDetail?: string): ToolPresentation {
  const raw = rawName.trim();
  const lower = raw.toLowerCase();

  if (/^error:/.test(lower)) {
    return {
      Icon: CircleAlert,
      live: "Handling an issue…",
      done: "Encountered an issue",
      detail: suppliedDetail ?? raw.replace(/^error:\s*/i, ""),
    };
  }
  if (/web[_ -]?search|search[_ -]?query|browser\.search/.test(lower)) {
    return { Icon: Search, live: "Searching the web…", done: "Searched the web", detail: suppliedDetail };
  }
  if (/computer[_ -]?setup|provision/.test(lower)) {
    return { Icon: Monitor, live: "Setting up the computer…", done: "Set up the computer", detail: suppliedDetail };
  }
  if (/screenshot|computer|open[_ -]?url|navigate|browser/.test(lower)) {
    return { Icon: Globe2, live: "Using the computer…", done: "Used the computer", detail: suppliedDetail };
  }
  if (/apply[_ -]?patch|file[_ -]?change|\bedit\b|\bwrite[_ -]?file\b/.test(lower)) {
    return { Icon: FilePenLine, live: "Editing files…", done: "Edited files", detail: suppliedDetail };
  }
  if (/^asked?\s+@|ask[_ -]?bot|list[_ -]?bots/.test(lower)) {
    const [label, ...rest] = raw.split(":");
    return {
      Icon: Users,
      live: "Contacting another bot…",
      done: /^asked?\s+@/i.test(label) ? label.replace(/^asked/i, "Contacted") : "Contacted another bot",
      detail: suppliedDetail ?? (rest.join(":").trim() || undefined),
    };
  }
  if (/shell|terminal|command|exec|\bbash\b|\bzsh\b/.test(lower) || /\s/.test(raw)) {
    return { Icon: Terminal, live: "Running a command…", done: "Ran a command", detail: suppliedDetail ?? raw };
  }

  const name = humanize(raw);
  return { Icon: Wrench, live: `${name}…`, done: name, detail: suppliedDetail };
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.max(1, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
}

function StatusMark({ state, Icon }: { state: "running" | "done" | "failed"; Icon?: Icon }) {
  if (state === "running") return <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />;
  if (state === "failed") return <CircleAlert size={14} className="text-danger" />;
  if (Icon) return <Icon size={14} />;
  return <Check size={14} className="text-success" />;
}

interface ActivityDisclosureProps {
  messages: Message[];
  startAt: number;
  endAt: number;
  active?: ActiveTurn;
  liveCommentary?: LiveCommentary;
  statusOverride?: string;
}

/** One assistant turn's thinking, commentary, and tools in a compact row. */
export function ActivityDisclosure({
  messages,
  startAt,
  endAt,
  active,
  liveCommentary,
  statusOverride,
}: ActivityDisclosureProps) {
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const panelId = `activity-${useId().replace(/:/g, "")}`;
  const toolMessages = messages.filter((message) => Boolean(message.tool));
  const failed = toolMessages.some((message) => message.tool?.ok === false);
  const hasCommentary = messages.some((message) => Boolean(message.text)) || Boolean(liveCommentary?.text);
  const expandable = messages.length > 0 || Boolean(liveCommentary?.text);
  const working = Boolean(statusOverride || (active && active.stage !== "answering"));

  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [active]);

  const currentTool = active?.currentTool ?? [...toolMessages].reverse().find((message) => message.tool?.ok === undefined)?.tool?.name;
  const currentPresentation = currentTool ? toolPresentation(currentTool) : null;
  const duration = formatDuration((active ? now : endAt) - (active?.startedAt ?? startAt));
  const completeVerb = toolMessages.length || hasCommentary ? "Worked" : "Thought";
  const label = statusOverride ?? (failed
    ? "Finished with an issue"
    : active?.stage === "thinking"
      ? "Thinking…"
      : active?.stage === "tool" && currentPresentation
        ? currentPresentation.live
        : active?.stage === "commentary"
          ? "Working…"
          : `${completeVerb} for ${duration}`);

  const headerState: "running" | "done" | "failed" = failed ? "failed" : working ? "running" : "done";
  const HeaderIcon = active?.stage === "tool" ? currentPresentation?.Icon : undefined;

  const entries = useMemo(
    () => [
      ...messages.map((message) => ({ kind: "message" as const, message })),
      ...(liveCommentary?.text ? [{ kind: "live" as const, text: liveCommentary.text }] : []),
    ],
    [messages, liveCommentary?.text],
  );

  return (
    <div className="flex w-full justify-start" data-activity-disclosure>
      <div className="min-w-0 max-w-[70%]">
        <button
          type="button"
          aria-expanded={expandable ? expanded : undefined}
          aria-controls={expandable ? panelId : undefined}
          disabled={!expandable}
          onClick={() => expandable && setExpanded((value) => !value)}
          className={cn(
            "group flex min-h-11 max-w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[13.5px] text-ink-secondary transition-colors",
            expandable ? "hover:bg-raised/40 hover:text-ink" : "cursor-default",
          )}
        >
          <span className={cn("shrink-0", headerState === "running" && "text-ink-secondary")}>
            <StatusMark state={headerState} Icon={HeaderIcon} />
          </span>
          <span aria-live="polite" className="min-w-0 truncate font-medium">
            {label}
          </span>
          {toolMessages.length > 0 && (
            <span className="shrink-0 text-[12px] text-ink-secondary/60">
              · {toolMessages.length} {toolMessages.length === 1 ? "action" : "actions"}
            </span>
          )}
          {expandable && (
            <ChevronDown
              size={14}
              className={cn(
                "ml-auto shrink-0 text-ink-secondary/70 transition-transform duration-200 motion-reduce:transition-none",
                expanded && "rotate-180",
              )}
            />
          )}
        </button>

        {expandable && (
          <div
            id={panelId}
            aria-hidden={!expanded}
            inert={!expanded}
            className={cn(
              "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
              expanded ? "grid-rows-[1fr] opacity-100" : "pointer-events-none grid-rows-[0fr] opacity-0",
            )}
          >
            <div className="min-h-0 overflow-hidden">
              <div className="mt-1 max-h-[min(420px,50vh)] overflow-y-auto rounded-xl border border-hairline/40 bg-panel/75 px-3 py-2.5 shadow-lg shadow-black/10">
                <div className="relative space-y-3 before:absolute before:bottom-2 before:left-[7px] before:top-2 before:w-px before:bg-hairline/60">
                  {entries.map((entry, index) => {
                    if (entry.kind === "live") {
                      return (
                        <div key="live-commentary" className="relative flex gap-3 pl-0.5">
                          <span className="z-10 mt-0.5 flex size-3.5 shrink-0 items-center justify-center bg-panel text-ink-secondary">
                            <Loader2 size={13} className="animate-spin motion-reduce:animate-none" />
                          </span>
                          <div className="min-w-0 flex-1 pb-0.5 text-[13px] leading-relaxed text-ink-secondary">
                            <div className="mb-0.5 text-[11.5px] font-medium uppercase tracking-wide text-ink-secondary/60">
                              Progress update
                            </div>
                            <ChatMarkdown text={entry.text} streaming />
                          </div>
                        </div>
                      );
                    }

                    const message = entry.message;
                    if (message.tool) {
                      const presentation = toolPresentation(message.tool.name, message.tool.detail);
                      const itemRunning = Boolean(active && message.tool.ok === undefined && active.stage !== "answering");
                      const itemState = message.tool.ok === false ? "failed" : itemRunning ? "running" : "done";
                      return (
                        <div key={message.id} className="relative flex gap-3 pl-0.5">
                          <span className="z-10 mt-0.5 flex size-3.5 shrink-0 items-center justify-center bg-panel text-ink-secondary">
                            <StatusMark state={itemState} Icon={presentation.Icon} />
                          </span>
                          <div className="min-w-0 flex-1 pb-0.5">
                            <div className={cn("text-[13px] font-medium", itemState === "failed" ? "text-danger" : "text-ink-secondary")}>
                              {itemState === "running" ? presentation.live : presentation.done}
                            </div>
                            {presentation.detail && (
                              <div className="mt-0.5 whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed text-ink-secondary/65">
                                {presentation.detail}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={message.id || `commentary-${index}`} className="relative flex gap-3 pl-0.5">
                        <span className="z-10 mt-0.5 flex size-3.5 shrink-0 items-center justify-center bg-panel text-ink-secondary">
                          <BotMessageSquare size={13} />
                        </span>
                        <div className="min-w-0 flex-1 pb-0.5 text-[13px] leading-relaxed text-ink-secondary">
                          <div className="mb-0.5 text-[11.5px] font-medium uppercase tracking-wide text-ink-secondary/60">
                            Progress update
                          </div>
                          <ChatMarkdown text={message.text ?? ""} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
