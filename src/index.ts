import * as fs from "node:fs/promises";
import * as path from "node:path";

import { type ActivityState, definePlugin, PluginContext, PluginError } from "@t3tools/plugin-api";
import * as Effect from "effect/Effect";

import { connectDiscord, type DiscordConnection } from "./discord.ts";
import { type Config, parseConfig, pickThread, toActivity } from "./presence.ts";

/** The Application ID of the shared "p0code" Discord app; set your own `clientId` to show another name. */
const DEFAULT_CLIENT_ID = "1578237157804605440";
const DEFAULT_CONFIG = { clientId: DEFAULT_CLIENT_ID, showProject: true, largeImage: "" };
/** Also keeps under Discord's limit of five activity updates in twenty seconds. */
const POLL = "5 seconds";

/** Reads the config, writing the defaults the first time. */
const readConfig = async (file: string): Promise<Config> => {
  try {
    return parseConfig(await fs.readFile(file, "utf8"));
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
    }
    return DEFAULT_CONFIG;
  }
};

export default definePlugin({
  manifest: {
    id: "discord-presence",
    name: "Discord presence",
    description:
      "Shows what your agents are doing on your Discord profile: the model, whether it is working or waiting for you, and the project name.",
    version: "0.1.2",
    apiVersion: 1,
    unofficial: true,
    externalServices: ["Discord"],
    capabilities: ["network:outbound", "orchestration:read-activity"],
    httpRoutes: [],
  },
  actions: {},
  start: Effect.gen(function* () {
    const context = yield* PluginContext;
    const configFile = path.join(context.dataDir, "config.json");
    const since = Date.now();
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
      const config = yield* Effect.promise(() => readConfig(configFile));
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
      const ids = yield* context.agentActivity.activeThreadIds;
      const states = (yield* Effect.forEach(ids, context.agentActivity.read)).filter(
        (state) => state !== null,
      );
      last = pickThread(states) ?? last;
      const activity = toActivity({ states, last, since, config });
      const next = JSON.stringify(activity);
      if (next !== sent) {
        discord.setActivity(activity);
        sent = next;
      }
      yield* report("Showing on Discord");
    }).pipe(
      Effect.catch((error) => report(error.message)),
    );

    yield* tick.pipe(Effect.andThen(Effect.sleep(POLL)), Effect.forever, Effect.forkScoped);
    return { actions: {} };
  }),
});
