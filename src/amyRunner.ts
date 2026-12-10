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

function amyRoot(): string {
  const fromEnv = process.env.AMY_ROOT;
  const root = fromEnv ?? join(import.meta.dir, "..", "vendor", "amy", AMY_VERSION);
  if (!existsSync(join(root, "lib"))) {
    throw new Error(
      `amy ${AMY_VERSION} not found at ${root}. ` +
        `Download amy-${AMY_VERSION}-windows-x64.zip and unzip it there (see README).`,
    );
  }
  return root;
}

export async function runAmy(opts: AmyOptions): Promise<AmyResult> {
  const root = amyRoot();
  const java = join(root, "runtime", "bin", javaBinary());
  if (!existsSync(java)) throw new Error(`bundled JVM missing: ${java}`);

  const globalFlags = ["--json", ...(opts.flags ?? [])];
  if (opts.account) globalFlags.push("--account", opts.account);

  const cmd = [
    java,
    "-Djava.awt.headless=true",
    // Without these, amy writes JSON using the Windows default charset and non-ASCII comes
    // back mangled. (Input is still lossy — see src/verify.ts.)
    "-Dstdout.encoding=UTF-8",
    "-Dstderr.encoding=UTF-8",
    "-Dstdin.encoding=UTF-8",
    "-cp",
    join(root, "lib", "*"),
    "com.vitorpamplona.amethyst.cli.MainKt",
    // Global flags come before the verb. This order is not cosmetic.
    ...globalFlags,
    ...opts.argv,
  ];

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
