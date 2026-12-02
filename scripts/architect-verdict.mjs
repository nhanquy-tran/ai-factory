// The architect's review comment, for the workflow to post. The agent writes it to the verdict file when
// its Write permission works; otherwise its final reply (the `result` message of Claude Code's execution file)
// is the comment. PulsePath #177: the Write permission was denied and every architect review failed.
//   node architect-verdict.mjs <verdict-file> [execution-file]
// Writes the comment to <verdict-file> when it came from the reply, and prints the verdict
// (looks-good | changes-needed), or nothing when neither source holds one.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

const MARK = /<!-- factory-architect (\{.*?\}) -->/;

export function verdictOf(text = "") {
  const m = MARK.exec(text);
  if (!m) return "";
  try {
    const v = JSON.parse(m[1]).verdict;
    return ["looks-good", "changes-needed"].includes(v) ? v : "";
  } catch {
    return "";
  }
}

// The final reply in an execution file: a JSON array of messages, or JSON lines.
export function finalReply(raw = "") {
  let messages = [];
  try {
    const parsed = JSON.parse(raw);
    messages = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    messages = raw.split("\n").filter(Boolean).flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
  }
  const result = messages.filter((m) => m && m.type === "result" && typeof m.result === "string").at(-1);
  return result?.result ?? "";
}

// The comment from the file, else from the reply (from its first "Architecture review" line, if present).
export function resolveVerdict(fileText, execText) {
  if (verdictOf(fileText)) return { comment: fileText, verdict: verdictOf(fileText), source: "file" };
  const reply = finalReply(execText);
  const at = reply.indexOf("Architecture review");
  const comment = (at >= 0 ? reply.slice(at) : reply).trim();
  const verdict = verdictOf(comment);
  return verdict ? { comment: `${comment}\n`, verdict, source: "reply" } : { comment: "", verdict: "", source: "none" };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [file, exec] = process.argv.slice(2);
  const read = (p) => (p && existsSync(p) ? readFileSync(p, "utf8") : "");
  const r = resolveVerdict(read(file), read(exec));
  if (r.source === "reply") {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, r.comment);
  }
  if (r.verdict) console.log(r.verdict);
}
