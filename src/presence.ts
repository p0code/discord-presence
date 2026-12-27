import type { ActivityState } from "@t3tools/plugin-api";

import type { Activity } from "./discord.ts";

export interface Config {
  /** The Application ID of your own Discord application. Its name is what "Playing …" shows. */
  readonly clientId: string;
  /** Project names are visible to anyone who can see your profile. */
  readonly showProject: boolean;
  /** An https image URL, or the key of an art asset; empty uses the default "p0code" asset. */
  readonly largeImage: string;
}

export const parseConfig = (text: string): Config => {
  const raw: unknown = JSON.parse(text);
  const field = (key: string): unknown =>
    typeof raw === "object" && raw !== null ? Reflect.get(raw, key) : undefined;
  const clientId = field("clientId");
  const showProject = field("showProject");
  const largeImage = field("largeImage");
  return {
    clientId: typeof clientId === "string" && /^\d{15,25}$/.test(clientId) ? clientId : "",
    // 0.1.x wrote true automatically. Only a new, explicit choice counts as consent.
    showProject: field("version") === 2 && showProject === true,
    largeImage: typeof largeImage === "string" ? largeImage : "",
  };
};

const isWaiting = (state: ActivityState) =>
  state.phase === "waiting_for_approval" || state.phase === "waiting_for_input";
const isWorking = (state: ActivityState) => state.phase === "running" || state.phase === "starting";

/** The thread to show: one that needs you first, then the most recently updated working one. */
export const pickThread = (states: ReadonlyArray<ActivityState>): ActivityState | null =>
  states
    .filter((state) => isWaiting(state) || isWorking(state))
    .toSorted(
      (a, b) =>
        Number(isWaiting(b)) - Number(isWaiting(a)) || b.updatedAt.localeCompare(a.updatedAt),
    )[0] ?? null;

/** Art assets uploaded to the default Discord application, keyed by provider. */
const PROVIDER_ASSETS: ReadonlyArray<readonly [RegExp, string, string]> = [
  [/claude|opus|sonnet|haiku|fable|mythos/i, "claude", "Claude"],
  [/gpt|codex|\bo\d\b/i, "openai", "OpenAI"],
  [/gemini|antigravity/i, "antigravity", "Antigravity"],
  [/opencode|deepseek|qwen|glm|kimi|minimax|big pickle|beam/i, "opencode", "OpenCode"],
];

/** The provider's art asset for a model name, or null when the name is not recognised. */
export const providerAsset = (modelTitle: string) => {
  const match = PROVIDER_ASSETS.find(([pattern]) => pattern.test(modelTitle));
  return match === undefined ? null : { key: match[1], text: match[2] };
};

const ACRONYMS = new Set(["gpt", "glm", "ai", "api"]);

/** "claude-opus-5-5" becomes "Claude Opus 5.5"; names that already read well are left alone. */
export const prettyModel = (title: string) => {
  // Routing prefixes ("openrouter/meta/muse-spark-1") and variant suffixes (":free") are
  // noise on a profile card, so show just the last segment, without any ":…" suffix.
  const bare = (title.split("/").at(-1) ?? title).replace(/:[a-z0-9._-]+$/i, "");
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(bare)) return bare;
  const words = bare.split("-").flatMap((word) => (word === "" ? [] : [word]));
  const out: string[] = [];
  for (const word of words) {
    const previous = out.at(-1);
    if (/^\d+$/.test(word) && previous !== undefined && /^\d+(\.\d+)*$/.test(previous)) {
      out[out.length - 1] = `${previous}.${word}`;
    } else {
      out.push(
        ACRONYMS.has(word) ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1),
      );
    }
  }
  return out.join(" ");
};

/** Discord rejects text shorter than 2 or longer than 128 characters. */
const fit = (text: string) => (text.length > 128 ? `${text.slice(0, 127)}…` : text.padEnd(2, " "));

export const toActivity = (input: {
  readonly states: ReadonlyArray<ActivityState>;
  readonly workingSubagentCount?: number;
  /** Only the model is used while idle. */
  readonly last: ActivityState | null;
  readonly since: number;
  readonly config: Config;
}): Activity => {
  const current = pickThread(input.states);
  const shown = current ?? input.last;
  const working = input.states.filter(isWorking).length;
  const waiting = input.states.filter(isWaiting).length;
  const children = input.workingSubagentCount ?? 0;
  // Written for someone looking at the profile, not the person at the keyboard: count
  // working and waiting agents separately instead of one lumped "sessions" number.
  const agents = (count: number) => `${count} agent${count === 1 ? "" : "s"}`;
  const parts: string[] = [];
  if (working > 0) parts.push(`${agents(working)} working`);
  if (children > 0) parts.push(`${children} subagent${children === 1 ? "" : "s"} working`);
  if (waiting > 0) {
    const verb = waiting === 1 ? "needs" : "need";
    parts.push(working > 0 ? `${waiting} ${verb} input` : `${agents(waiting)} ${verb} input`);
  }
  const details = parts.join(" · ") || "Idle";
  const project = input.config.showProject === true ? current?.projectTitle : undefined;
  // A host fallback or custom model label can repeat a private title, including in hover text.
  const title = shown?.modelTitle.trim() ?? "";
  const pretty = prettyModel(title);
  const privateTitle = [shown?.threadTitle, shown?.projectTitle].some((name) => {
    const value = name?.trim().toLowerCase();
    return value && (title.toLowerCase().includes(value) || pretty.toLowerCase().includes(value));
  });
  const modelName = privateTitle ? "" : pretty;
  const provider = modelName ? providerAsset(title) : null;
  const model = modelName ? `${current === null ? "Last on" : "Using"} ${modelName}` : "p0code";
  return {
    details: fit(details),
    state: fit([model, project].filter((part) => part).join(" · ")),
    timestamps: { start: input.since },
    assets: {
      large_image: input.config.largeImage === "" ? "p0code" : input.config.largeImage,
      large_text: "p0code Logo",
      ...(provider === null ? {} : { small_image: provider.key, small_text: modelName }),
    },
  };
};
