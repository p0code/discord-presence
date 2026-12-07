/** Discord's local IPC: frames of [opcode u32le][length u32le][JSON] over a per-user socket. */
import * as net from "node:net";
import * as path from "node:path";

const Op = { handshake: 0, frame: 1, close: 2, ping: 3, pong: 4 } as const;

export interface Activity {
  readonly details: string;
  readonly state?: string;
  readonly timestamps: { readonly start: number };
  readonly assets?: {
    readonly large_image: string;
    readonly large_text: string;
    readonly small_image?: string;
    readonly small_text?: string;
  };
}

export interface DiscordConnection {
  readonly alive: () => boolean;
  readonly setActivity: (activity: Activity) => void;
  readonly close: () => void;
}

const socketPaths = (): ReadonlyArray<string> => {
  if (process.platform === "win32") {
    return Array.from({ length: 10 }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`);
  }
  const base = process.env.XDG_RUNTIME_DIR ?? process.env.TMPDIR ?? "/tmp";
  // Snap and Flatpak builds of Discord nest their socket.
  return ["", "app/com.discordapp.Discord", "snap.discord"].flatMap((sub) =>
    Array.from({ length: 10 }, (_, i) => path.join(base, sub, `discord-ipc-${i}`)),
  );
};

const encode = (op: number, body: unknown): Buffer => {
  const data = Buffer.from(JSON.stringify(body));
  const head = Buffer.alloc(8);
  head.writeUInt32LE(op, 0);
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data]);
};

const open = (file: string): Promise<net.Socket> =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection(file);
    socket.once("error", reject);
    socket.once("connect", () => {
      socket.off("error", reject);
      resolve(socket);
    });
  });

/** Resolves once Discord accepts `clientId`; rejects with a message fit to show a person. */
export const connectDiscord = async (
  clientId: string,
  paths: ReadonlyArray<string> = socketPaths(),
): Promise<DiscordConnection> => {
  let socket: net.Socket | undefined;
  for (const file of paths) {
    socket = await open(file).catch(() => undefined);
    if (socket) break;
  }
  if (!socket) throw new Error("Discord is not running on this machine.");
  const connected = socket;
  let alive = true;
  let pending = Buffer.alloc(0);
  let nonce = 0;

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => fail("Discord did not answer."), 5_000);
    const fail = (message: string) => {
      clearTimeout(timer);
      alive = false;
      connected.destroy();
      reject(new Error(message));
    };
    connected.on("error", () => fail("The connection to Discord failed."));
    connected.on("close", () => fail("Discord closed the connection."));
    connected.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 8) {
        const op = pending.readUInt32LE(0);
        const end = 8 + pending.readUInt32LE(4);
        if (pending.length < end) return;
        const body = pending.subarray(8, end).toString();
        pending = pending.subarray(end);
        if (op === Op.ping) connected.write(encode(Op.pong, JSON.parse(body)));
        else if (op === Op.close) fail(`Discord refused the connection: ${body}`);
        else if (op === Op.frame && body.includes('"READY"')) {
          clearTimeout(timer);
          resolve();
        }
      }
    });
    connected.write(encode(Op.handshake, { v: 1, client_id: clientId }));
  });

  return {
    alive: () => alive,
    setActivity: (activity) => {
      connected.write(
        encode(Op.frame, {
          cmd: "SET_ACTIVITY",
          args: { pid: process.pid, activity },
          nonce: String(++nonce),
        }),
      );
    },
    // Discord clears the activity when the socket goes away.
    close: () => {
      alive = false;
      connected.destroy();
    },
  };
};
