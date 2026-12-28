import { ENVELOPE_FONT, roughMeasure, type TextMeasure } from "@/lib/envelope-layout";

/** Large, so that what the browser rounds does not show. */
const SAMPLE_PX = 100;
let context: CanvasRenderingContext2D | null | undefined;

/** How wide the browser makes a line in the envelope's font (#3730), as a part of the text's height. */
export const measureText: TextMeasure = (line) => {
  if (typeof document === "undefined") return roughMeasure(line);
  if (context === undefined) context = document.createElement("canvas").getContext("2d");
  if (!context) return roughMeasure(line);
  context.font = `${line.strong ? "bold " : ""}${SAMPLE_PX}px ${ENVELOPE_FONT}`;
  return context.measureText(line.text).width / SAMPLE_PX;
};
