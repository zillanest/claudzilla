#!/usr/bin/env node
// Mask (claude/experimental/mask.md): margin runs this for each full report that carries a work type.
//   node worktype.mjs <session id> <turn> <type> <mask>   print the line to add to the report's reply, or nothing
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stateDir } from "./rules-guard.mjs";

const HERE = dirname(realpathSync(fileURLToPath(import.meta.url)));
const OFFER = `mask: this is an investigation, and no mask is on. Each clue gets a source. If the cause is still open when this reply ends and your next step is more investigating, offer the detective mask as the second offer in Next: or "mask" and I'll work it as a detective. Skip the offer if you already made it for this case, or if the detective text is in force above.`;
const MASK_OFF = "mask: off. The detective text above no longer applies.";
const MASK_AGAIN = "mask: detective is on again; its text is above.";

const statePath = (sid) => join(stateDir(), `worktype-${String(sid).replace(/[^\w-]/g, "")}.json`);
const fresh = () => ({ type: null, from: null, turn: null, run: 0, mask: null, loaded: [], declined: false });
function load(sid) {
  try { return { ...fresh(), ...JSON.parse(readFileSync(statePath(sid), "utf8")) }; } catch { return fresh(); }
}
const save = (sid, s) => writeFileSync(statePath(sid), JSON.stringify(s));

function detective(s) {
  const text = readFileSync(join(HERE, "..", "experimental", "mask", "investigate.md"), "utf8").trimEnd();
  s.loaded = ["detective"];
  return text;
}

function next(s, type, mask) {
  const loaded = s.loaded.includes("detective");
  if (mask === "off") {
    const was = s.mask;
    s.declined = true;
    s.mask = null;
    return was ? MASK_OFF : "";
  }
  if (mask === "on") {
    const again = s.declined && loaded;
    s.mask = "investigate";
    s.declined = false;
    return again ? MASK_AGAIN : detective(s);
  }
  if (s.mask && s.mask === type && !loaded) return detective(s);
  return type === "investigate" && !s.mask && !s.declined ? OFFER : "";
}

export function worktypeLine(sid, turn, type, mask) {
  const s = load(sid);
  if (type !== s.type) Object.assign(s, { from: s.type, type, run: 1 });
  else if (turn !== s.turn) s.run++;
  s.turn = turn;
  const line = next(s, type, mask);
  save(sid, s);
  return line;
}

export function clearLoaded(sid) {
  save(sid, { ...load(sid), loaded: [] });
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [sid, turn, type, mask = ""] = process.argv.slice(2);
    const { isOn } = await import("./experimental.mjs");
    if (sid && type && isOn("mask")) process.stdout.write(worktypeLine(sid, Number(turn), type, mask));
  } catch { /* never fail the report */ }
}
