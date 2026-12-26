import type { CSSProperties, ReactNode } from "react";
import { isGone } from "@/app/load-error";

const RETRY_LINK: CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  color: "var(--color-accent)",
  cursor: "pointer",
  fontSize: "inherit",
  textDecoration: "underline",
};

/**
 * What stands where something should be that could not be read, with the way to ask again (#3691). A
 * list, a picker or a card draws it before it says that there is nothing here: after a failed read
 * nobody knows that.
 */
export function LoadFailed({
  onRetry,
  style,
  children,
}: {
  onRetry: () => void;
  /** Where it stands: a margin or a padding, as its neighbours have it. */
  style?: CSSProperties;
  /** The sentence: *The sales could not be loaded.* */
  children: ReactNode;
}) {
  return (
    <p role="alert" style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-error)", ...style }}>
      {children}{" "}
      <button type="button" onClick={onRetry} style={RETRY_LINK}>
        Try again
      </button>
    </p>
  );
}

/**
 * A detail screen without its record (#3691): it says that the thing is not there only when the server
 * answered so, and otherwise that it could not be loaded.
 */
export function RecordNotShown({
  error,
  gone,
  failed,
  onRetry,
}: {
  error: unknown;
  /** *This trade no longer exists.*, with a way on where the screen has one. */
  gone: ReactNode;
  /** *The trade could not be loaded.* */
  failed: string;
  onRetry: () => void;
}) {
  if (!isGone(error)) return <LoadFailed onRetry={onRetry}>{failed}</LoadFailed>;
  return <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--color-text-muted)" }}>{gone}</p>;
}
