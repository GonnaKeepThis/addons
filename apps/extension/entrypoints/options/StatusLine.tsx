/**
 * One status line: plain words first, the technical line only behind
 * "Details" (for a bug report), never on its own.
 */
export function StatusLine(props: {
  state?: "running" | "ok" | "error" | "info";
  children: React.ReactNode;
  detail?: string | undefined;
  as?: "div" | "p";
}) {
  const Tag = props.as ?? "div";
  const tone = props.state === "error" ? "error" : props.state === "ok" ? "ok" : "";
  return (
    <Tag className={`status ${tone}`} role="status">
      {props.children}
      {props.detail && (
        <details className="status-detail">
          <summary>Details</summary>
          <code>{props.detail}</code>
        </details>
      )}
    </Tag>
  );
}
