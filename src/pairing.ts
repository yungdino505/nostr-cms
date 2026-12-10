// Pairing a signer (NIP-46) from inside the app.
//
// `amy login --nostrconnect` prints a `nostrconnect://` offer and waits for a signer to answer.
// That offer is what becomes a QR code: scan it in any NIP-46 signer (Amber, Clave, nsec.app),
// approve, and amy persists a bunker
// account — no private key on this machine, which is decision 6 of the handoff.
//
// One pairing at a time, held in memory. The process is ours to kill: if the user closes the
// panel or the offer expires, nothing should keep waiting.

import QRCode from "qrcode";
import { buildCommand, runAmy, type AmyResult } from "./amyRunner";

export interface PairState {
  status: "idle" | "waiting" | "paired" | "failed";
  account: string;
  /** The offer to encode as a QR, once amy has printed it. */
  uri?: string;
  npub?: string;
  error?: string;
  startedAt?: number;
  expiresAt?: number;
}

interface Running {
  proc: ReturnType<typeof Bun.spawn>;
  state: PairState;
}

let running: Running | null = null;

export function pairingState(): PairState {
  if (!running) return { status: "idle", account: "" };
  return running.state;
}

export interface StartOptions {
  account: string;
  /** Shown in the signer's approval prompt. */
  name: string;
  /** How long to wait for a signer before giving up. */
  seconds?: number;
  /**
   * Ask the signer to pre-approve our event kinds. Off by default, because a prompt per
   * publish is the cheapest oversight there is; on means "stop asking me about these kinds".
   */
  trusted?: boolean;
  /** Kinds this app publishes, used for the --perms request. */
  kinds?: number[];
}

/**
 * amy refuses `login` when the account already exists ("use a fresh --data-dir or delete it
 * first"), which is what a half-finished earlier attempt leaves behind. Pick a name that is
 * actually free instead of failing at the last moment.
 */
async function pickFreeAccount(desired: string, runner = runAmy): Promise<string> {
  try {
    const res = await runner({ argv: ["status"] });
    const accounts = (res.json as { accounts?: Array<{ name: string }> } | null)?.accounts ?? [];
    const taken = new Set(accounts.map((a) => a.name));
    if (!taken.has(desired)) return desired;
    for (let i = 2; i < 50; i++) if (!taken.has(`${desired}-${i}`)) return `${desired}-${i}`;
  } catch {
    /* if status cannot be read, try the name as given */
  }
  return desired;
}

export async function startPairing(opts: StartOptions, runner = runAmy): Promise<PairState> {
  cancelPairing();

  const seconds = opts.seconds ?? 300;
  const account = await pickFreeAccount(opts.account, runner);
  const state: PairState = {
    status: "waiting",
    account: account,
    startedAt: Date.now(),
    expiresAt: Date.now() + seconds * 1000,
  };

  // Same launch rules as every other amy call: resolved binary, UTF-8 streams.
  const proc = launchLogin({ ...opts, account }, seconds);
  running = { proc, state };

  void pump(proc, state, account);
  return state;
}

function launchLogin(opts: StartOptions, seconds: number) {
  const argv = ["--json", "--account", opts.account, "login", "--nostrconnect", "--name", opts.name, "--timeout", String(seconds)];

  if (opts.trusted) {
    const kinds = opts.kinds?.length ? opts.kinds : [1, 30023, 30402];
    argv.push("--perms", kinds.map((k) => `sign_event:${k}`).join(","));
  }

  return spawnAmy(argv);
}

function spawnAmy(argv: string[]) {
  return Bun.spawn({
    cmd: buildCommand(argv),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
}

/** amy prints the offer on stderr, one line, and the JSON result at the end. */
async function pump(proc: ReturnType<typeof Bun.spawn>, state: PairState, account: string) {
  const decoder = new TextDecoder();
  let buffer = "";

  const consume = async (stream: ReadableStream<Uint8Array>) => {
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const match = buffer.match(/nostrconnect:\/\/[^\s"']+/);
      if (match && !state.uri) state.uri = match[0];
    }
  };

  await Promise.all([consume(proc.stdout), consume(proc.stderr)]);
  const code = await proc.exited;

  if (state.uri === undefined && code !== 0) {
    state.status = "failed";
    // Never swallow what amy said: the usual causes are an existing account, an amy too old
    // for this command, or a relay it cannot reach, and each has its own line of text.
    const said = buffer
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("WARNING:") && !l.startsWith("[nostrconnect]"))
      .slice(-3)
      .join(" · ");
    state.error = said ? `amy exited ${code}: ${said}` : `amy exited ${code} without a pairing offer`;
    return;
  }

  // Exit 0 does not prove someone approved: ask amy who this account is now.
  const who = await runAmy({ account, argv: ["whoami"] });
  const npub = (who.json as { npub?: string } | null)?.npub;
  if (code === 0 && npub) {
    state.status = "paired";
    state.npub = npub;
  } else {
    state.status = "failed";
    state.error = describeFailure(who);
  }
}

function describeFailure(result: AmyResult): string {
  const payload = result.json as { error?: string; detail?: string } | null;
  if (payload?.error === "timeout") return "no signer answered in time — start again and scan sooner";
  if (payload?.detail) return payload.detail;
  return "pairing did not complete";
}

export function cancelPairing(): void {
  if (!running) return;
  try {
    running.proc.kill();
  } catch {
    /* already gone */
  }
  running = null;
}

/** SVG of the current offer, for the panel. */
export async function pairingQr(): Promise<string | null> {
  const uri = running?.state.uri;
  if (!uri) return null;
  return QRCode.toString(uri, { type: "svg", margin: 1, width: 320, errorCorrectionLevel: "M" });
}
