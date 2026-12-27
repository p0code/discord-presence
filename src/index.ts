import * as fs from "node:fs/promises";
import * as path from "node:path";

import { type ActivityState, definePlugin, PluginContext, PluginError } from "@t3tools/plugin-api";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { connectDiscord, type DiscordConnection } from "./discord.ts";
import { type Config, parseConfig, pickThread, toActivity } from "./presence.ts";

/** The Application ID of the shared "p0code" Discord app; set your own `clientId` to show another name. */
const DEFAULT_CLIENT_ID = "1578237157804605440";
const DEFAULT_CONFIG = {
  version: 2,
  clientId: DEFAULT_CLIENT_ID,
  showProject: false,
  largeImage: "",
};
const Settings = Schema.Struct({ showProject: Schema.Boolean });
/** Also keeps under Discord's limit of five activity updates in twenty seconds. */
const POLL = "5 seconds";

/** Reads the config, writing the defaults the first time. */
const readConfig = async (file: string): Promise<Config> => {
  try {
    return parseConfig(await fs.readFile(file, "utf8"));
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`, { flag: "wx" });
      return DEFAULT_CONFIG;
    }
    throw cause;
  }
};

export default definePlugin({
  manifest: {
    id: "discord-presence",
    name: "Discord presence",
    description:
      "Shows the model, working agents and subagents, and requests for input on Discord. Project names are hidden by default.",
    version: "0.2.0",
    settings: [
      {
        key: "showProject",
        type: "boolean",
        label: "Show project name on Discord",
        description: "Anyone who can see your Discord activity can see the active project name.",
      },
    ],
    apiVersion: 1,
    unofficial: true,
    externalServices: ["Discord"],
    capabilities: ["network:outbound", "orchestration:read-activity"],
    httpRoutes: [],
  },
  actions: {
    "settings.get": { input: Schema.Struct({}), output: Settings },
    "settings.set": {
      input: Schema.Struct({ key: Schema.Literal("showProject"), value: Schema.Boolean }),
      output: Settings,
    },
  },
  start: Effect.gen(function* () {
    const context = yield* PluginContext;
    const configFile = path.join(context.dataDir, "config.json");
    const lock = yield* Semaphore.make(1);
    const configRead = Effect.tryPromise({
      try: () => readConfig(configFile),
      catch: () => new PluginError({ message: "Could not read Discord presence config.json." }),
    });
    const since = Date.now();
    let revision = 0;
    let discord: DiscordConnection | undefined;
    let clientId = "";
    let last: ActivityState | null = null;
    let sent = "";
    let reported: string | null = null;

    const report = (message: string | null) =>
      Effect.suspend(() => {
        if (message === reported) return Effect.void;
        reported = message;
        return context.reportStatus(message);
      });
    const disconnect = () => {
      discord?.close();
      discord = undefined;
      sent = "";
    };
    yield* Effect.addFinalizer(() => Effect.sync(disconnect));

    const tick = Effect.gen(function* () {
      const started = revision;
      const config = yield* lock.withPermits(1)(configRead);
      const wanted = config.clientId === "" ? DEFAULT_CLIENT_ID : config.clientId;
      if (wanted !== clientId || !discord?.alive()) {
        disconnect();
        clientId = wanted;
        discord = yield* Effect.tryPromise({
          try: () => connectDiscord(wanted),
          catch: (cause) =>
            new PluginError({
              message: cause instanceof Error ? cause.message : "Could not reach Discord.",
            }),
        });
      }
      const { threadIds, workingSubagentCount } = context.agentActivity.activeSummary
        ? yield* context.agentActivity.activeSummary
        : { threadIds: yield* context.agentActivity.activeThreadIds, workingSubagentCount: 0 };
      const states = (yield* Effect.forEach(threadIds, context.agentActivity.read)).filter(
        (state) => state !== null,
      );
      // A setting may have changed during the Discord handshake or the activity read.
      if (started !== revision) return;
      last = pickThread(states) ?? last;
      const activity = toActivity({ states, last, since, config, workingSubagentCount });
      const next = JSON.stringify(activity);
      if (next !== sent) {
        discord.setActivity(activity);
        sent = next;
      }
      yield* report("Showing on Discord");
    }).pipe(
      Effect.catch((error) => {
        disconnect();
        return report(error.message);
      }),
    );

    yield* tick.pipe(Effect.andThen(Effect.sleep(POLL)), Effect.forever, Effect.forkScoped);
    return {
      actions: {
        "settings.get": () =>
          lock.withPermits(1)(configRead.pipe(Effect.map(({ showProject }) => ({ showProject })))),
        "settings.set": ({ value }: { value: boolean }) =>
          lock.withPermits(1)(
            Effect.gen(function* () {
              const config = yield* configRead;
              const updated = { ...config, version: 2, showProject: value };
              yield* Effect.tryPromise({
                try: async () => {
                  const temp = `${configFile}.tmp`;
                  await fs.writeFile(temp, `${JSON.stringify(updated, null, 2)}\n`);
                  await fs.rename(temp, configFile);
                },
                catch: () =>
                  new PluginError({ message: "Could not save Discord presence config.json." }),
              });
              revision++;
              if (!value) disconnect();
              return { showProject: value };
            }),
          ),
      },
    };
  }),
});
