import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import type { Banned } from "./copy";

/**
 * Finds banned synonyms (ui/copy.ts BANNED) in anything a person reads:
 * string literals, template text, JSX text and the text of HTML and Markdown
 * pages. Code identifiers, storage keys, message types and log lines are
 * skipped, because nobody reads those. For tests only (it loads TypeScript):
 * ui/copy.test.ts runs it over the add-on, and a build's extras over theirs
 * (lib/extras/testing.ts).
 */

/** A string that may keep a banned word, and why. `file` is relative to the base; empty matches every file. */
export interface Allowed {
  file: string;
  text: RegExp;
  why: string;
}

/** JSX attributes and object keys that hold code, not copy. */
const CODE_ATTRS = new Set([
  "className", "class", "id", "key", "type", "role", "href", "src", "name", "rel", "target", "htmlFor", "accept", "mode",
  "autoComplete", "inputMode", "pattern", "method", "action", "kind", "icon", "tone", "variant", "size", "lang", "dir",
  "keywords", "where", "what", "site", "scope", "page", "sync", "event", "reason", "status", "level", "testid",
]);

const looksLikeCode = (s: string) =>
  !s.trim() ||
  /^[a-z0-9_$:.\-\/#?=&@*[\]{}()|^+,]*$/.test(s) || // ids, keys, selectors, paths, mime types
  /^[a-z]+(\.[a-zA-Z]+)+$/.test(s) || // setting ids
  /^(https?|chrome|moz|about|data|blob):/.test(s) ||
  /^[.#[\w-]+[\s>~+][\s\S]*[{]/.test(s) || // css
  /^\s*[.#@:]?[\w-]+\s*\{/.test(s) ||
  /[{;]\s*[\w-]+\s*:\s*[^;]+;/.test(s); // a stylesheet in a template

interface Found {
  file: string;
  line: number;
  text: string;
}

export function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(tsx?|html)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

function isConsoleArg(node: ts.Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isCallExpression(p)) {
      const callee = p.expression.getText();
      if (/^console\.|\.debug$|^log$|^debug$/.test(callee)) return true;
    }
    if (ts.isBlock(p) || ts.isSourceFile(p)) return false;
  }
  return false;
}

function skipLiteral(node: ts.Node): boolean {
  const p = node.parent;
  if (!p) return true;
  if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || ts.isLiteralTypeNode(p)) return true;
  if (ts.isCallExpression(p) && p.expression.kind === ts.SyntaxKind.ImportKeyword) return true;
  if (ts.isPropertyAssignment(p) && p.name === node) return true;
  if (ts.isElementAccessExpression(p)) return true;
  if (ts.isCaseClause(p)) return true;
  if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(p.operatorToken.kind)) return true;
  for (let a: ts.Node | undefined = p; a && !ts.isJsxElement(a) && !ts.isJsxSelfClosingElement(a); a = a.parent)
    if (ts.isJsxAttribute(a)) {
      if (CODE_ATTRS.has(a.name.getText())) return true;
      break;
    }
  if (ts.isPropertyAssignment(p) && CODE_ATTRS.has(p.name.getText())) return true;
  // querySelector("..."), matches("..."), addEventListener("...") and friends
  if (ts.isCallExpression(p)) {
    const callee = p.expression.getText();
    if (/(querySelector(All)?|closest|matches|addEventListener|removeEventListener|getAttribute|setAttribute|hasAttribute|createElement|getItem|setItem|getURL|startsWith|endsWith|includes|split|replace|test|toLowerCase|get|has|delete)$/.test(callee)) return true;
  }
  return isConsoleArg(node);
}

function strings(path: string, base: string): Found[] {
  const file = relative(base, path);
  const source = readFileSync(path, "utf8");
  if (path.endsWith(".html") || path.endsWith(".md")) {
    const text = path.endsWith(".html") ? source.replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "\n") : source;
    return text.split("\n").flatMap((t, i) => (t.trim() ? [{ file, line: i + 1, text: t.trim() }] : []));
  }
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: Found[] = [];
  const add = (node: ts.Node, text: string) => {
    if (looksLikeCode(text)) return;
    out.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, text });
  };
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (!skipLiteral(node)) add(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      if (!skipLiteral(node)) add(node, [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join("…"));
    } else if (ts.isJsxText(node)) {
      add(node, node.getText().replace(/\s+/g, " ").trim());
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Every banned word in `files`, as "file:line \"word\" (use …): text"; paths are relative to `base`. */
export function bannedHits(files: readonly string[], base: string, rules: readonly Banned[], allow: readonly Allowed[] = []): string[] {
  const problems: string[] = [];
  for (const path of files) {
    for (const s of strings(path, base)) {
      for (const rule of rules) {
        const m = rule.pattern.exec(s.text);
        if (!m) continue;
        if (rule.allowIn?.some((prefix) => s.file.startsWith(prefix))) continue;
        if (allow.some((a) => (!a.file || s.file === a.file) && a.text.test(s.text))) continue;
        problems.push(`${s.file}:${s.line} "${m[0]}" (use ${rule.use}): ${s.text.slice(0, 140)}`);
      }
    }
  }
  return problems;
}
