// End-to-end through the real publish path: lane → validator → amy → verify.
//
// This is the same code a form would call. It signs the good fixture with the throwaway
// account and checks the signature, so T1's seam and T2's gate are proven together.
// Run: bun run sign-draft

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { podcastEpisode, type Draft } from "../src/lane";
import { signDraft } from "../src/publish";
import { AMY_VERSION, runAmy } from "../src/amyRunner";

const ACCOUNT = process.env.AMY_FIXTURE_ACCOUNT ?? "fixture-test";
const OUT_DIR = join(import.meta.dir, "..", "out");

const draft: Draft = {
  title: "Detroit Starter Pack",
  body: "Show notes for the fixture episode. Detroit, the whole thing.",
  podcastGuid: "917393e3-1b1e-5cef-ace4-edaa54e1f810",
  itemGuid: "3b0d4a52-6c6c-5f0e-9f43-1f2b0c7d8e11",
  audioUrl: "https://hotwax.example/audio/ep20.mp3",
};

console.log(`amy ${AMY_VERSION} · lane ${podcastEpisode.id} v${podcastEpisode.conventionsVersion}`);

const outcome = await signDraft(
  { lane: podcastEpisode, draft, account: ACCOUNT, flags: ["--secret-backend", "plaintext"] },
);

if (!outcome.ok) {
  console.error("FAIL  draft rejected:");
  for (const e of outcome.errors) console.error(`  - [${e.where}] ${e.message}`);
  process.exit(1);
}

const event = outcome.event!;
mkdirSync(OUT_DIR, { recursive: true });
const file = join(OUT_DIR, "draft-event.json");
writeFileSync(file, JSON.stringify(event, null, 2));

const verified = await runAmy({ argv: ["verify", "-"], stdin: JSON.stringify(event) });
if (verified.code !== 0) {
  console.error("FAIL  amy verify rejected the draft event", verified.stderr);
  process.exit(1);
}

const tags = event.tags.map((t) => t[0]).join(" ");
console.log(`event:   ${event.id.slice(0, 16)}…  kind ${event.kind}`);
console.log(`tags:    ${tags}`);
console.log(`verify:  ${JSON.stringify(verified.json)}`);
console.log(`written: ${file}`);
console.log("PASS  validated, signed, verified");
