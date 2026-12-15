// Reading a tool's answer in a view (#3237). No DOM and no library here, so `pnpm test:unit` holds it.

/** A tool result as the host hands it to a view: MCP's own shape, reduced to what a view reads. */
export interface ToolResultLike {
  readonly content?: readonly { readonly type: string; readonly text?: string }[];
  readonly structuredContent?: unknown;
  readonly isError?: boolean;
}

/** A tool's answer, for a view. */
export interface ToolAnswer {
  /**
   * What the view draws. A tool written for a view answers it as `structuredContent`; for any other
   * tool it is the answer's JSON, read from its text, and `{}` when the text is not a JSON object.
   */
  readonly data: Readonly<Record<string, unknown>>;
  /** The text the assistant read: every text block, in order. */
  readonly text: string;
}

/**
 * The sentence of a refusal. A tool that refuses answers its sentence, a blank line, and the same
 * refusal as JSON for a client that branches on the code — a person is shown the sentence.
 */
export function refusalSentence(text: string): string {
  const sentence = text.split("\n\n")[0].trim();
  return sentence === "" ? "The tool refused the call and did not say why." : sentence;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function answerOf(result: ToolResultLike): ToolAnswer {
  const text = (result.content ?? [])
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");
  if (isRecord(result.structuredContent)) return { data: result.structuredContent, text };
  try {
    const parsed: unknown = JSON.parse(text);
    return { data: isRecord(parsed) ? parsed : {}, text };
  } catch {
    return { data: {}, text };
  }
}
