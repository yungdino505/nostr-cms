// The one seam between this app and amy.
//
// Every call to amy goes through here. Nothing else in the codebase spawns a process.
//
// Windows notes that are load-bearing:
//   - We do NOT use bin\amy.bat. The .bat runs
//       java -Djava.awt.headless=true -cp "<root>\lib\*" com.vitorpamplona.amethyst.cli.MainKt %*
//     and `%*` re-parses every argument through cmd.exe, which mangles JSON in --tags.
//     Instead we invoke the bundled java.exe directly with an argv array: no shell, no quoting.
//   - amy writes the JSON contract to stdout and JVM warnings (--enable-native-access) to
//     stderr. Never treat non-empty stderr as failure. Trust the exit code.
//   - Exit codes are contractual: 0 ok, 1 error, 2 bad args, 124 timeout.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { resolveAmy } from "./paths";

export const AMY_VERSION = "1.22.0";

/**
 * The bundled runtime ships `java.exe` on Windows and `java` elsewhere. Everything else about
 * this app is platform-neutral (Bun, bun:sqlite, 127.0.0.1, plain HTML), so this is the only
 * place the OS leaks in — and the only thing to change when the vendored build is not the
 * Windows one.
 */
export function javaBinary(platform: string = process.platform): string {
  return platform === "win32" ? "java.exe" : "java";
}

export interface AmyResult {
  code: number;
  /** Parsed stdout JSON (amy --json emits one JSON object per success). */
  json: unknown | null;
  stdout: string;
  stderr: string;
}

export interface AmyOptions {
  /** Account name from `~/.amy/<account>`. Required for anything that signs. */
  account?: string;
  /** argv after the global flags, e.g. ["event", "--kind", "30023", ...]. */
  argv: string[];
  /** Written to the child's stdin (e.g. a signed event for `publish`). */
  stdin?: string;
  /** Extra global flags, e.g. ["--secret-backend", "ncryptsec"]. */
  flags?: string[];
}

/** How to start amy: a PATH install runs directly, a bundled copy runs through its own JVM. */
function launchPrefix(): { cmd: string[]; jvmFlags: string[] } {
  const source = resolveAmy(AMY_VERSION);

  // A distro/Homebrew install is its own launcher — JVM flags would be passed as arguments.
  if (source.mode === "path") return { cmd: [source.binary], jvmFlags: [] };

  const root = source.root;
  if (!existsSync(join(root, "lib"))) {
    throw new Error(
      `amy ${AMY_VERSION} not found at ${root}, and no \`amy\` on PATH. ` +
        `Install amy (a package or release zip), unpack it into ${root}, or set AMY_ROOT.`,
    );
  }
  const java = join(root, "runtime", "bin", javaBinary());
  if (!existsSync(java)) throw new Error(`bundled JVM missing: ${java}`);

  return {
    cmd: [java],
    // Without these, amy writes JSON in the platform charset and non-ASCII comes back mangled.
    jvmFlags: [
      "-Djava.awt.headless=true",
      "-Dstdout.encoding=UTF-8",
      "-Dstderr.encoding=UTF-8",
      "-Dstdin.encoding=UTF-8",
      "-cp",
      join(root, "lib", "*"),
      "com.vitorpamplona.amethyst.cli.MainKt",
    ],
  };
}

/**
 * The exact argv for any amy invocation. Exported because a long-running call (pairing) needs
 * the same launch rules as the short ones, and duplicating them is how they drift.
 */
export function buildCommand(argv: string[], globalFlags: string[] = ["--json"]): string[] {
  const launch = launchPrefix();
  return [...launch.cmd, ...launch.jvmFlags, ...globalFlags, ...argv];
}

export async function runAmy(opts: AmyOptions): Promise<AmyResult> {
  const globalFlags = ["--json", ...(opts.flags ?? [])];
  if (opts.account) globalFlags.push("--account", opts.account);

  const cmd = buildCommand(opts.argv, globalFlags);

  const proc = Bun.spawn({
    cmd,
    stdin: opts.stdin === undefined ? "ignore" : new TextEncoder().encode(opts.stdin),
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  // Success objects go to stdout, failures go to stderr as {"error","detail"}. Parse both,
  // or a refused publish looks like silence.
  return { code, stdout, stderr, json: parseJson(stdout) ?? parseJson(stderr) };
}

/** amy --json prints one JSON object; ignore anything else on stdout. */
function parseJson(stdout: string): unknown | null {
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.startsWith("{") && !line.startsWith("[")) continue;
    try {
      return JSON.parse(line);
    } catch {
      // keep looking
    }
  }
  return null;
}
