// Shared helpers for the android-compose static gates: find source files and blank out Kotlin comments.
import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

const SKIP = new Set(["node_modules", "build"]);

export function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = join(dir, d.name);
    if (d.isDirectory()) return SKIP.has(d.name) || d.name.startsWith(".") ? [] : walk(full);
    return [full];
  });
}

export const rel = (root, file) => relative(root, file).split(sep).join("/");

// Production code only: anything under a src/main/ folder.
export const isMain = (path) => /(^|\/)src\/main\//.test(path);

// app/src/main/AndroidManifest.xml -> app; data/samsung/src/main/x.kt -> data/samsung; src/main/x.kt -> "."
export function moduleOf(path) {
  const i = path.indexOf("src/main/");
  const m = path.slice(0, i).replace(/\/$/, "");
  return m || ".";
}

export const lineAt = (text, index) => text.slice(0, index).split("\n").length;

// Replaces comments (and, with blankStrings, the contents of string literals) with spaces, keeping every index
// and line number. Understands nested block comments, raw strings, escapes, char literals and ${...} templates.
export function stripKotlin(text, { blankStrings = false } = {}) {
  const out = text.split("");
  const blank = (i) => {
    if (i < out.length && out[i] !== "\n") out[i] = " ";
  };
  const stack = [];
  let mode = "code";
  let braces = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (mode === "code") {
      if (text.startsWith("//", i)) {
        while (i < text.length && text[i] !== "\n") blank(i++);
      } else if (text.startsWith("/*", i)) {
        let depth = 0;
        do {
          if (text.startsWith("/*", i)) depth++;
          else if (text.startsWith("*/", i)) depth--;
          else {
            blank(i++);
            continue;
          }
          blank(i);
          blank(i + 1);
          i += 2;
        } while (i < text.length && depth > 0);
      } else if (text.startsWith('"""', i)) {
        mode = "raw";
        i += 3;
      } else if (c === '"') {
        mode = "str";
        i++;
      } else if (c === "'") {
        const m = /^'(?:\\.[^'\n]*|[^'\\\n])'/.exec(text.slice(i, i + 10));
        i += m ? m[0].length : 1;
      } else {
        if (c === "{") braces++;
        if (c === "}") {
          braces--;
          if (stack.length && braces === stack.at(-1).braces) mode = stack.pop().mode;
        }
        i++;
      }
      continue;
    }
    if (mode === "str" && c === "\\") {
      if (blankStrings) blank(i), blank(i + 1);
      i += 2;
    } else if ((mode === "str" && (c === '"' || c === "\n")) || (mode === "raw" && text.startsWith('"""', i))) {
      i += mode === "raw" ? 3 : 1;
      mode = "code";
    } else if (text.startsWith("${", i)) {
      stack.push({ mode, braces });
      braces++;
      mode = "code";
      i += 2;
    } else {
      if (blankStrings) blank(i);
      i++;
    }
  }
  return out.join("");
}
