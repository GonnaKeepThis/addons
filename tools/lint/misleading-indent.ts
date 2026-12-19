/**
 * Finds a statement indented as if it belonged to the brace-less if, else or
 * loop above it, when it runs on its own:
 *
 *   if (command === TOGGLE)
 *     changeQuietly(["overlay."]);
 *     void changeOverlay(...);   // runs for every command
 *
 * TypeScript has no such check (GCC calls it -Wmisleading-indentation). The
 * test next to this file runs it over every tracked source file.
 */
import ts from "typescript";

export type Finding = { file: string; line: number; text: string };

/** The brace-less body a statement ends with, if any (the last else, a loop's body). */
function braceless(s: ts.Statement): ts.Statement | undefined {
  let body: ts.Statement | undefined;
  if (ts.isIfStatement(s)) body = s.elseStatement ?? s.thenStatement;
  else if (ts.isForStatement(s) || ts.isForInStatement(s) || ts.isForOfStatement(s) || ts.isWhileStatement(s) || ts.isLabeledStatement(s)) body = s.statement;
  if (!body || ts.isBlock(body)) return undefined;
  return braceless(body) ?? body;
}

export function misleadingIndent(file: string, source: string): Finding[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const column = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).character;
  const line = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line;
  const found: Finding[] = [];
  const list = (statements: ts.NodeArray<ts.Statement>) => {
    statements.forEach((s, i) => {
      const next = statements[i + 1];
      const body = next && braceless(s);
      if (!body) return;
      // The body on a line of its own, and the next statement lined up deeper than its owner.
      if (line(body) > line(s) && line(next) > line(body) && column(next) > column(s))
        found.push({ file, line: line(next) + 1, text: next.getText(sf).split("\n")[0]! });
    });
  };
  const visit = (n: ts.Node): void => {
    if (ts.isSourceFile(n) || ts.isBlock(n) || ts.isModuleBlock(n) || ts.isCaseClause(n) || ts.isDefaultClause(n)) list(n.statements);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}
