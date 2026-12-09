// Three-way merge of one conflict block whose common base holds only import/export statements (mycrm #216, #228, #232):
// both branches added a name to the same `import { … } from "./api"` or edited the same barrel export, and may have
// inserted code after it. Statements are merged per module: names either side added are kept, names either side
// removed from the base are dropped. New code from both sides follows, ours first. Returns lines, or null when the
// block is anything else.

const START = /^\s*(import|export)\b/;
const END = /["']\s*;?\s*$/;
const FROM = /^(?:import|export)\b[\s\S]*\bfrom\s+["'][^"']+["']\s*;?$|^import\s+["'][^"']+["']\s*;?$/;

function parse(text) {
  const t = text.replace(/\s+/g, " ").trim();
  const m = /^(import|export)\s+(type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']\s*(;?)$/.exec(t);
  if (m) {
    const names = m[3].split(",").map((n) => n.trim()).filter(Boolean);
    return { key: `${m[1]}|${m[2] ? "type" : ""}|${m[4]}`, kind: m[1], type: Boolean(m[2]), module: m[4], semi: m[5], names, text };
  }
  return { key: `raw|${t}`, raw: true, text };
}

// Splits a side into its leading `… from "x"` statements (blank lines between them allowed) and the code after them.
function split(lines) {
  const statements = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim() === "") {
      const next = lines.slice(i).find((l) => l.trim() !== "");
      if (next !== undefined && START.test(next)) { i++; continue; }
      break;
    }
    if (!START.test(lines[i])) break;
    let j = i;
    while (j < lines.length && !END.test(lines[j])) j++;
    if (j === lines.length) break;
    const text = lines.slice(i, j + 1).join("\n");
    if (!FROM.test(text.replace(/\s+/g, " ").trim())) break;
    statements.push(parse(text));
    i = j + 1;
  }
  return { statements, body: lines.slice(i) };
}

function byKey(statements) {
  const map = new Map();
  for (const s of statements) {
    const prev = map.get(s.key);
    if (prev && !s.raw) map.set(s.key, { ...prev, names: [...new Set([...prev.names, ...s.names])], text: prev.text + "\n" + s.text });
    else if (!prev) map.set(s.key, s);
  }
  return map;
}

const bare = (n) => n.replace(/^type\s+/, "");
const byName = (x, y) => bare(x).localeCompare(bare(y), "en", { sensitivity: "base" });
const isSorted = (names) => names.every((n, i) => i === 0 || byName(names[i - 1], n) <= 0);

function format(s, names, multiline) {
  const head = `${s.kind} ${s.type ? "type " : ""}`;
  const one = `${head}{ ${names.join(", ")} } from "${s.module}"${s.semi}`;
  if (!multiline && one.length <= 120) return [one];
  return [`${head}{`, ...names.map((n) => `  ${n},`), `} from "${s.module}"${s.semi}`];
}

export function mergeStatements(ours, base, theirs) {
  const [b, o, t] = [split(base), split(ours), split(theirs)];
  if (b.body.some((l) => l.trim() !== "")) return null;
  const [bm, om, tm] = [byKey(b.statements), byKey(o.statements), byKey(t.statements)];
  // A side that deleted a whole base statement replaced it: that is a real conflict for a person.
  if ([...bm.keys()].some((k) => !om.has(k) || !tm.has(k))) return null;
  const out = [];
  for (const key of new Set([...om.keys(), ...tm.keys()])) {
    const [bs, os, ts] = [bm.get(key), om.get(key), tm.get(key)];
    const s = os || ts;
    if (s.raw) { out.push(...s.text.split("\n")); continue; }
    const removed = new Set((bs?.names ?? []).filter((n) => (os && !os.names.includes(n)) || (ts && !ts.names.includes(n))));
    let names = [...new Set([...(os?.names ?? []), ...(ts?.names ?? [])])].filter((n) => !removed.has(n));
    if (!names.length) continue;
    if (isSorted(os?.names ?? []) && isSorted(ts?.names ?? [])) names = names.sort(byName);
    out.push(...format(s, names, s.text.includes("\n")));
  }
  return [...out, ...o.body, ...t.body];
}
