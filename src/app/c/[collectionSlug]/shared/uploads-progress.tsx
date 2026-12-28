import type { CSSProperties } from "react";
import { ProgressBar } from "@/app/progress-bar";
import { transferText, type Transfer } from "./upload-progress";
import type { UploadsView } from "./use-uploads";

/**
 * Files on their way from a card, a panel or a dialog (#3725): all of them together, and each one being sent.
 * Files that wait are only counted, so it stays a few lines however many were chosen. A single file is one line.
 */
export function UploadsProgress({ uploads, style }: { uploads: UploadsView | null; style?: CSSProperties }) {
  if (!uploads) return null;
  const { files, whole } = uploads;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", ...style }}>
      {whole.files > 1 && <Line name={`Uploading, ${whole.sent} of ${whole.files} done`} transfer={whole} strong />}
      {files.map((file) => (
        <Line key={file.key} name={file.name} transfer={file} />
      ))}
    </div>
  );
}

function Line({ name, transfer, strong = false }: { name: string; transfer: Transfer; strong?: boolean }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: "0.8125rem", minWidth: 0 }}>
      <div style={{ display: "flex", gap: "0.75rem", minWidth: 0 }}>
        <span
          style={{
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            fontWeight: strong ? 600 : 400,
            color: "var(--color-text-primary)",
          }}
        >
          {name}
        </span>
        <span style={{ flexShrink: 0, color: "var(--color-text-muted)", fontVariantNumeric: "tabular-nums" }}>
          {transferText(transfer)}
        </span>
      </div>
      <ProgressBar fraction={transfer.fraction} />
    </div>
  );
}
