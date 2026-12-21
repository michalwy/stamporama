import type { CSSProperties } from "react";
import { SOURCE_CODE_URL, sourceCodeLabel } from "@/lib/source-code";

/**
 * The link to the program's source (#3441), quiet enough for a footer: it takes the size and colour
 * of the line it stands in. `noreferrer` because a shared page's address is a secret.
 */
export function SourceCodeLink({ language, style }: { language?: string | null; style?: CSSProperties }) {
  return (
    <a
      href={SOURCE_CODE_URL}
      target="_blank"
      rel="noopener noreferrer"
      style={{ color: "inherit", textDecoration: "underline", ...style }}
    >
      {sourceCodeLabel(language)}
    </a>
  );
}
