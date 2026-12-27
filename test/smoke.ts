/** Runs the built bundle against a fake Discord socket and fake agent activity. */
import * as assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import * as fs from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

import { PluginContext, type ActivityState, type Plugin } from "@t3tools/plugin-api";
import * as Effect from "effect/Effect";

import {
  parseConfig,
  prettyModel,
  providerAsset,
  toActivity,
  type Config,
} from "../src/presence.ts";

assert.notEqual(process.platform, "win32", "This test requires isolated Unix sockets.");
const root = await fs.mkdtemp(path.join(os.tmpdir(), "dp-"));
interface Body {
  readonly client_id?: string;
  readonly args?: { readonly activity: { readonly details: string; readonly state: string } };
}
const frames: Array<{ op: number; body: Body }> = [];
const events = new EventEmitter();
const server = net.createServer((socket) => {
  socket.on("close", () => events.emit("closed"));
  let pending = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 8 && pending.length >= 8 + pending.readUInt32LE(4)) {
      const end = 8 + pending.readUInt32LE(4);
      const op = pending.readUInt32LE(0);
      frames.push({ op, body: JSON.parse(pending.subarray(8, end).toString()) });
      pending = pending.subarray(end);
      if (op !== 0) {
        events.emit("activity");
        continue;
      }
      const ready = Buffer.from(JSON.stringify({ cmd: "DISPATCH", evt: "READY" }));
      const head = Buffer.alloc(8);
      head.writeUInt32LE(1, 0);
      head.writeUInt32LE(ready.length, 4);
      socket.write(Buffer.concat([head, ready]));
    }
  });
});
process.env.XDG_RUNTIME_DIR = root;
await new Promise<void>((resolve) => server.listen(path.join(root, "discord-ipc-0"), resolve));
await fs.writeFile(
  path.join(root, "config.json"),
  JSON.stringify({ clientId: "123456789012345678", showProject: true, largeImage: "custom" }),
);

const statuses: Array<string | null> = [];
const context = {
  dataDir: root,
  reportStatus: (message: string | null) => Effect.sync(() => void statuses.push(message)),
  agentActivity: {
    activeThreadIds: Effect.die("unexpected legacy read"),
    activeSummary: Effect.succeed({ threadIds: ["a"], workingSubagentCount: 2 }),
    read: () =>
      Effect.succeed({
        projectTitle: "demo",
        threadTitle: "secret thread",
        modelTitle: "claude-sonnet-5-5",
        phase: "running",
        updatedAt: "2026-12-04T00:00:00.000Z",
      }),
  },
};
const { default: plugin }: { default: Plugin } = await import(`${process.cwd()}/dist/plugin.mjs`);

assert.equal(plugin.manifest.settings?.[0]?.key, "showProject");
assert.equal(
  plugin.manifest.version,
  JSON.parse(await fs.readFile("package.json", "utf8")).version,
);
const waitFor = (event: string) =>
  Effect.promise(() => once(events, event, { signal: AbortSignal.timeout(8000) }));
const program = Effect.scoped(
  Effect.gen(function* () {
    const started = yield* plugin.start;
    yield* waitFor("activity");
    assert.equal(frames[0]?.body.client_id, "123456789012345678");
    const activity = frames[1]?.body.args?.activity;
    assert.equal(activity?.details, "1 agent working · 2 subagents working");
    assert.equal(activity?.state, "Using Claude Sonnet 5.5");
    assert.doesNotMatch(JSON.stringify(frames), /demo|secret thread/);
    assert.deepEqual(statuses, ["Showing on Discord"]);
    assert.deepEqual(yield* started.invoke("settings.get", {}), { showProject: false });
    for (const input of [
      { key: "showProject", value: "true" },
      { key: "clientId", value: true },
    ]) {
      assert.equal(
        (yield* Effect.flip(started.invoke("settings.set", input))).message,
        "Invalid action input.",
      );
    }
    const toggle = (value: boolean) =>
      started.invoke("settings.set", { key: "showProject", value });
    assert.deepEqual(yield* toggle(true), { showProject: true });
    assert.deepEqual(yield* started.invoke("settings.get", {}), { showProject: true });
    yield* waitFor("activity");
    assert.equal(frames[2]?.body.args?.activity.state, "Using Claude Sonnet 5.5 · demo");
    assert.doesNotMatch(JSON.stringify(frames), /secret thread/);
    const closed = once(events, "closed", { signal: AbortSignal.timeout(2000) });
    assert.deepEqual(yield* toggle(false), { showProject: false });
    yield* Effect.promise(() => closed);
    assert.deepEqual(yield* started.invoke("settings.get", {}), { showProject: false });
  }),
) as Effect.Effect<void, unknown, PluginContext>;
await Effect.runPromise(
  program.pipe(
    Effect.provideService(PluginContext, context as unknown as PluginContext["Service"]),
  ),
);
const saved = parseConfig(await fs.readFile(path.join(root, "config.json"), "utf8"));
assert.deepEqual(saved, {
  clientId: "123456789012345678",
  showProject: false,
  largeImage: "custom",
});
for (const raw of [
  null,
  {},
  { showProject: true },
  { version: 2, showProject: "true" },
  { version: 2, showProject: 1 },
]) {
  assert.equal(parseConfig(JSON.stringify(raw)).showProject, false);
}

// A first run on an older host still works and writes a private config.
await fs.unlink(path.join(root, "config.json"));
const legacy = {
  ...context,
  agentActivity: { activeThreadIds: Effect.succeed(["a"]), read: context.agentActivity.read },
};
const firstRun = Effect.scoped(
  plugin.start.pipe(Effect.andThen(waitFor("activity")), Effect.asVoid),
) as Effect.Effect<void, unknown, PluginContext>;
await Effect.runPromise(
  firstRun.pipe(
    Effect.provideService(PluginContext, legacy as unknown as PluginContext["Service"]),
  ),
);
assert.equal(frames.at(-1)?.body.args?.activity.details, "1 agent working");
assert.equal(frames.at(-1)?.body.args?.activity.state, "Using Claude Sonnet 5.5");
assert.equal(
  JSON.parse(await fs.readFile(path.join(root, "config.json"), "utf8")).showProject,
  false,
);

// Wording cases the fake socket above cannot reach: counts read from the viewer's side.
const config: Config = { clientId: "", showProject: true, largeImage: "" };
const state = (
  phase: ActivityState["phase"],
  modelTitle = "claude-sonnet-5-5",
  updatedAt = "2026-12-04T00:00:00.000Z",
): ActivityState =>
  ({
    environmentId: "env",
    threadId: "thread",
    projectTitle: "demo",
    threadTitle: "demo thread",
    phase,
    headline: "",
    modelTitle,
    updatedAt,
    deepLink: "",
  }) as unknown as ActivityState;
const activityFor = (states: ReadonlyArray<ActivityState>, last: ActivityState | null = null) =>
  toActivity({ states, last, since: 0, config });

assert.equal(activityFor([state("running"), state("running")]).details, "2 agents working");
assert.equal(
  activityFor([state("running"), state("waiting_for_input")]).details,
  "1 agent working · 1 needs input",
);
assert.equal(
  activityFor([state("running"), state("starting"), state("waiting_for_approval")]).details,
  "2 agents working · 1 needs input",
);
assert.equal(activityFor([state("waiting_for_input")]).details, "1 agent needs input");
assert.equal(
  activityFor([state("waiting_for_input"), state("waiting_for_approval")]).details,
  "2 agents need input",
);
const idle = activityFor([], state("completed"));
assert.equal(idle.details, "Idle");
assert.equal(idle.state, "Last on Claude Sonnet 5.5");

const privateActivity = (
  states: ActivityState[],
  workingSubagentCount: number,
  last: ActivityState | null = null,
) => toActivity({ states, workingSubagentCount, last, since: 0, config: saved });
assert.equal(privateActivity([], 1).details, "1 subagent working");
assert.equal(
  privateActivity([state("waiting_for_input")], 2).details,
  "2 subagents working · 1 agent needs input",
);
assert.equal(
  privateActivity([state("running"), state("starting"), state("waiting_for_input")], 1).details,
  "2 agents working · 1 subagent working · 1 needs input",
);
for (const model of ["", "claude-demo", "demo thread", "claude/demo thread"]) {
  const fallback = state("running", model);
  for (const payload of [privateActivity([fallback], 1), privateActivity([], 0, fallback)]) {
    assert.equal(payload.state, "p0code");
    assert.doesNotMatch(JSON.stringify(payload), /demo|thread/i);
    assert.equal(payload.assets?.small_text, undefined);
  }
}

// Slash-prefixed ids lose their routing prefix (and ":free"-style suffixes); provider art
// is still picked from the full title, and meta/muse models match no provider.
assert.equal(prettyModel("openrouter/meta/muse-spark-1"), "Muse Spark 1");
assert.equal(prettyModel("openrouter/meta/muse-spark-1:free"), "Muse Spark 1");
assert.equal(providerAsset("openrouter/meta/muse-spark-1"), null);
assert.deepEqual(providerAsset("openrouter/anthropic/claude-sonnet-5-5"), {
  key: "claude",
  text: "Claude",
});
const routed = activityFor([state("running", "openrouter/meta/muse-spark-1")]);
assert.equal(routed.state, "Using Muse Spark 1 · demo");
assert.equal(routed.assets?.small_image, undefined);

assert.equal(prettyModel("claude-opus-5-5"), "Claude Opus 5.5");
assert.equal(prettyModel("gpt-6.1-sol"), "GPT 6.1 Sol");
assert.equal(prettyModel("Claude Opus 5.5"), "Claude Opus 5.5");
assert.equal(prettyModel("DeepSeek V4 Pro"), "DeepSeek V4 Pro");

server.close();
await fs.rm(root, { recursive: true, force: true });
console.log("ok");
process.exit(0);
