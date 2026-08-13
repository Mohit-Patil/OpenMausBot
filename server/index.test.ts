// API smoke test: boots the real harness server (node server/index.ts)
// against a throwaway home directory and exercises the HTTP surface the
// app depends on. The config pins one deliberately-unknown driver so the
// suite is deterministic with or without agent CLIs installed — and pins
// the shadow-instance behavior end to end while it's at it.
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(SERVER_DIR, "..");
const PORT = 18800 + Math.floor(Math.random() * 10_000);
const BASE = `http://127.0.0.1:${PORT}`;

let child: ChildProcess;
let home: string;
let stderr = "";

const api = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "omb-api-test-"));
  // a fleet of exactly one unknown driver: no CLI probes, no network
  mkdirSync(join(home, ".openmausbot"), { recursive: true });
  writeFileSync(
    join(home, ".openmausbot", "config.json"),
    JSON.stringify({ instances: { ghost: { driver: "not-a-real-driver", displayName: "Ghost" } } }),
  );

  child = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
    cwd: ROOT,
    env: {
      ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      HOME: home,
      USERPROFILE: home,
      OMB_PORT: String(PORT),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr!.on("data", (c) => (stderr += c));

  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > deadline) throw new Error(`server never came up. stderr:\n${stderr}`);
    if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode}. stderr:\n${stderr}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}, 30_000);

afterAll(async () => {
  child?.kill("SIGTERM");
  await new Promise<void>((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.on("close", () => resolve());
    setTimeout(() => (child.kill("SIGKILL"), resolve()), 5_000).unref?.();
  });
  rmSync(home, { recursive: true, force: true });
});

describe("harness HTTP API", () => {
  it("identifies itself on /api/health", async () => {
    const { status, body } = await api("GET", "/api/health");
    expect(status).toBe(200);
    expect(body.app).toBe("openmausbot");
    expect(typeof body.pid).toBe("number");
  });

  it("seeds one starter bot with its greeting", async () => {
    const { status, body } = await api("GET", "/api/bots");
    expect(status).toBe(200);
    expect(body.bots.length).toBeGreaterThanOrEqual(1);
    expect(body.bots[0].messages.length).toBeGreaterThanOrEqual(2);
  });

  it("describes the configured fleet, shadows included", async () => {
    const { status, body } = await api("GET", "/api/instances");
    expect(status).toBe(200);
    expect(body.instances).toHaveLength(1);
    expect(body.instances[0]).toMatchObject({
      instanceId: "ghost",
      driverKind: "not-a-real-driver",
      displayName: "Ghost",
      snapshot: { state: "unavailable" },
    });
    expect(body.instances[0].snapshot.reason).toContain("not-a-real-driver");
  });

  it("creates, patches, and deletes a bot", async () => {
    const created = await api("POST", "/api/bots");
    expect(created.status).toBe(201);
    const bot = created.body.bot;

    const patched = await api("PATCH", `/api/bots/${bot.id}`, { name: "Renamed", pinned: true });
    expect(patched.status).toBe(200);
    expect(patched.body.bot).toMatchObject({ name: "Renamed", pinned: true });

    const missing = await api("PATCH", "/api/bots/does-not-exist", { name: "x" });
    expect(missing.status).toBe(404);

    const deleted = await api("DELETE", `/api/bots/${bot.id}`);
    expect(deleted.status).toBe(200);
    const after = await api("GET", "/api/bots");
    expect(after.body.bots.find((b: { id: string }) => b.id === bot.id)).toBeUndefined();
  });

  it("persists an answered onboarding card", async () => {
    const { body } = await api("GET", "/api/bots");
    const bot = body.bots[0];
    const card = bot.messages.find((m: { kind: string }) => m.kind === "options");
    const res = await api("PATCH", `/api/bots/${bot.id}/cards/${card.id}`, { answered: card.card.options[0] });
    expect(res.status).toBe(200);
    expect(res.body.message.card.answered).toBe(card.card.options[0]);
  });

  it("rejects an empty message and explains an unavailable provider", async () => {
    const { body } = await api("GET", "/api/bots");
    const bot = body.bots[0];

    const empty = await api("POST", `/api/bots/${bot.id}/messages`, { text: "   " });
    expect(empty.status).toBe(400);

    // the seeded bot's selection points at the ghost instance — sending a
    // real message must fail loudly, not 202-and-hang
    const send = await api("POST", `/api/bots/${bot.id}/messages`, { text: "hello?" });
    expect(send.status).toBe(409);
    expect(send.body.error).toContain("unavailable");
  });

  it("saves config keys write-only and reports booleans", async () => {
    const before = await api("GET", "/api/config");
    expect(before.body.box).toEqual({ configured: false });

    const put = await api("PUT", "/api/config", { box: { token: "tok_secret_value" } });
    expect(put.status).toBe(200);
    expect(put.body.box).toEqual({ configured: true });
    expect(JSON.stringify(put.body)).not.toContain("tok_secret_value");

    const after = await api("GET", "/api/config");
    expect(after.body.box).toEqual({ configured: true });
    expect(JSON.stringify(after.body)).not.toContain("tok_secret_value");

    const nothing = await api("PUT", "/api/config", {});
    expect(nothing.status).toBe(400);
  });

  it("stores and echoes the user profile (not write-only, unlike keys)", async () => {
    const put = await api("PUT", "/api/config", { profile: { name: "Ada Lovelace", email: "Ada@Example.com" } });
    expect(put.status).toBe(200);
    expect(put.body.profile).toEqual({ name: "Ada Lovelace", email: "Ada@Example.com" });

    const after = await api("GET", "/api/config");
    expect(after.body.profile).toEqual({ name: "Ada Lovelace", email: "Ada@Example.com" });
  });

  it("404s unknown routes with the route in the error", async () => {
    const res = await api("GET", "/api/definitely-not-a-route");
    expect(res.status).toBe(404);
    expect(res.body.error).toContain("/api/definitely-not-a-route");
  });
});

describe.skipIf(process.platform === "win32")("Codex activity event folding", () => {
  const activityPort = 28_800 + Math.floor(Math.random() * 10_000);
  const activityBase = `http://127.0.0.1:${activityPort}`;
  const fakeCodex = join(SERVER_DIR, "testing", "fake-codex-app-server.ts");
  let activityChild: ChildProcess;
  let activityHome: string;
  let activityStderr = "";

  const activityApi = async (
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; body: any }> => {
    const res = await fetch(`${activityBase}${path}`, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };

  const waitForActivityBot = async (
    botId: string,
    predicate: (bot: any) => boolean,
    timeoutMs = 10_000,
  ): Promise<any> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const current = await activityApi("GET", "/api/bots");
      const bot = current.body.bots.find((entry: { id: string }) => entry.id === botId);
      if (bot && predicate(bot)) return bot;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`timed out waiting for activity bot ${botId}. stderr:\n${activityStderr}`);
  };

  beforeAll(async () => {
    activityHome = mkdtempSync(join(tmpdir(), "omb-activity-api-test-"));
    mkdirSync(join(activityHome, ".openmausbot"), { recursive: true });
    chmodSync(fakeCodex, 0o755);
    writeFileSync(
      join(activityHome, ".openmausbot", "config.json"),
      JSON.stringify({
        instances: {
          codex: { driver: "codex", config: { cli: fakeCodex, fullAuto: false } },
        },
      }),
    );

    activityChild = spawn(process.execPath, [join(SERVER_DIR, "index.ts")], {
      cwd: ROOT,
      env: {
        ...(process.env.PATH ? { PATH: process.env.PATH } : {}),
        ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
        HOME: activityHome,
        USERPROFILE: activityHome,
        OMB_PORT: String(activityPort),
        FAKE_CODEX_MODE: "activity",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    activityChild.stderr!.on("data", (c) => (activityStderr += c));

    const deadline = Date.now() + 20_000;
    for (;;) {
      try {
        const res = await fetch(`${activityBase}/api/health`);
        if (res.ok) break;
      } catch {
        /* not up yet */
      }
      if (Date.now() > deadline) throw new Error(`activity server never came up. stderr:\n${activityStderr}`);
      if (activityChild.exitCode !== null) {
        throw new Error(`activity server exited ${activityChild.exitCode}. stderr:\n${activityStderr}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }, 30_000);

  afterAll(async () => {
    activityChild?.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      if (!activityChild || activityChild.exitCode !== null) return resolve();
      activityChild.on("close", () => resolve());
      setTimeout(() => (activityChild.kill("SIGKILL"), resolve()), 5_000).unref?.();
    });
    rmSync(activityHome, { recursive: true, force: true });
  });

  it("persists commentary as activity and patches completed web-search rows", async () => {
    const before = await activityApi("GET", "/api/bots");
    const bot = before.body.bots[0];
    const originalIds = new Set<string>(bot.messages.map((message: { id: string }) => message.id));

    const sent = await activityApi("POST", `/api/bots/${bot.id}/messages`, { text: "research compact activity" });
    expect(sent.status).toBe(202);

    let settled: any = null;
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const current = await activityApi("GET", "/api/bots");
      const candidate = current.body.bots.find((entry: { id: string }) => entry.id === bot.id);
      if (!candidate.busy && candidate.messages.some((message: any) => message.text === "Here is the final answer.")) {
        settled = candidate;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(settled, activityStderr).not.toBeNull();

    const produced = settled.messages.filter(
      (message: any) => !originalIds.has(message.id) && message.role === "bot",
    );
    const commentary = produced.find((message: any) => message.text === "Checking the latest sources.");
    const finalAnswer = produced.find((message: any) => message.text === "Here is the final answer.");
    expect(commentary).toMatchObject({ kind: "activity" });
    expect(finalAnswer).toMatchObject({ kind: "text" });
    expect(commentary.turnId).toBeTruthy();
    expect(produced.every((message: any) => message.turnId === commentary.turnId)).toBe(true);
    expect(commentary.turnStartedAt).toEqual(expect.any(Number));
    expect(produced.every((message: any) => message.turnStartedAt === commentary.turnStartedAt)).toBe(true);

    const searches = produced.filter((message: any) => message.tool?.name === "web_search");
    expect(searches).toHaveLength(2);
    expect(searches[0].tool).toEqual({
      name: "web_search",
      ok: true,
      detail: "compact activity UI · Codex commentary phase",
    });
    expect(searches[1].tool).toEqual({
      name: "web_search",
      ok: true,
      detail: "web search fallback query",
    });
    const activity = produced.filter((message: any) => message.kind === "activity");
    expect(activity.every((message: any) => typeof message.completedAt === "number")).toBe(true);
    expect(activity.every((message: any) => message.completedAt >= message.turnStartedAt)).toBe(true);
  });

  it("scopes provider-local tool IDs by thread and turn during concurrent activity", async () => {
    const before = await activityApi("GET", "/api/bots");
    const first = before.body.bots[0];
    const created = await activityApi("POST", "/api/bots");
    expect(created.status).toBe(201);
    const second = created.body.bot;
    const originalIds = new Map<string, Set<string>>([
      [first.id, new Set(first.messages.map((message: any) => message.id))],
      [second.id, new Set(second.messages.map((message: any) => message.id))],
    ]);

    const sends = await Promise.all([
      activityApi("POST", `/api/bots/${first.id}/messages`, { text: "[collision] first concurrent turn" }),
      activityApi("POST", `/api/bots/${second.id}/messages`, { text: "[collision] second concurrent turn" }),
    ]);
    expect(sends.map((send) => send.status)).toEqual([202, 202]);

    const settled = await Promise.all([
      waitForActivityBot(
        first.id,
        (bot) => !bot.busy && bot.messages.some((message: any) => message.text === "Here is the final answer."),
      ),
      waitForActivityBot(
        second.id,
        (bot) => !bot.busy && bot.messages.some((message: any) => message.text === "Here is the final answer."),
      ),
    ]);

    for (const bot of settled) {
      const produced = bot.messages.filter((message: any) => !originalIds.get(bot.id)!.has(message.id));
      const command = produced.find((message: any) => message.tool?.name === "ls -la");
      expect(command).toMatchObject({ tool: { name: "ls -la", ok: true } });
      expect(command.completedAt).toEqual(expect.any(Number));

      const enrichedSearch = produced.find(
        (message: any) => message.tool?.detail === "compact activity UI · Codex commentary phase",
      );
      expect(enrichedSearch).toMatchObject({ tool: { name: "web_search", ok: true } });
      expect(
        produced.filter((message: any) => message.tool).every((message: any) => message.tool.ok !== undefined),
      ).toBe(true);
    }
  });

  it("settles a pending tool as failed from a failed turn outcome", async () => {
    const created = await activityApi("POST", "/api/bots");
    const bot = created.body.bot;
    const originalIds = new Set<string>(bot.messages.map((message: any) => message.id));

    const sent = await activityApi("POST", `/api/bots/${bot.id}/messages`, { text: "[pending-tool-failure]" });
    expect(sent.status).toBe(202);
    const settled = await waitForActivityBot(bot.id, (candidate) => !candidate.busy);
    const command = settled.messages.find(
      (message: any) => !originalIds.has(message.id) && message.tool?.name === "ls -la",
    );

    expect(command).toMatchObject({ tool: { name: "ls -la", ok: false } });
    expect(command.turnStartedAt).toEqual(expect.any(Number));
    expect(command.completedAt).toEqual(expect.any(Number));
    expect(command.completedAt).toBeGreaterThanOrEqual(command.turnStartedAt);
  });

  it("settles a pending tool as failed when its turn is interrupted", async () => {
    const created = await activityApi("POST", "/api/bots");
    const bot = created.body.bot;
    const originalIds = new Set<string>(bot.messages.map((message: any) => message.id));

    const sent = await activityApi("POST", `/api/bots/${bot.id}/messages`, { text: "[pending-tool-interrupt]" });
    expect(sent.status).toBe(202);
    await waitForActivityBot(
      bot.id,
      (candidate) => candidate.busy && candidate.messages.some((message: any) => message.tool?.name === "ls -la"),
    );
    const interrupted = await activityApi("POST", `/api/bots/${bot.id}/interrupt`);
    expect(interrupted.status).toBe(200);

    const settled = await waitForActivityBot(bot.id, (candidate) => !candidate.busy);
    const command = settled.messages.find(
      (message: any) => !originalIds.has(message.id) && message.tool?.name === "ls -la",
    );
    expect(command).toMatchObject({ tool: { name: "ls -la", ok: false } });
    expect(command.completedAt).toEqual(expect.any(Number));
  });
});
