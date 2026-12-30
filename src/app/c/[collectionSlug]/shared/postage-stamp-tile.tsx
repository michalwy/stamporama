import { postageStampLabel } from "@/lib/franking-rules";
import { TAG_COLORS } from "@/lib/tag-colors";

// A postage stamp for franking as the screens draw it (#3746): a small stamp with its value, or with what
// is printed on it instead. The colour only tells two values apart at a glance, and is the value's own
// everywhere.

const HUES = TAG_COLORS.filter((c) => c !== "slate" && c !== "red");

function hueOf(label: string): string {
  let sum = 0;
  for (const char of label) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  return HUES[sum % HUES.length];
}

export function PostageStampTile({
  stamp,
  small = false,
}: {
  stamp: { mark: string | null; value: string; currency: string };
  small?: boolean;
}) {
  const hue = hueOf(postageStampLabel(stamp));
  const text = stamp.mark ?? stamp.value;
  const printed = stamp.mark === null;
  // A long mark is cut, never wrapped: its whole text is beside the tile in a list, and in the hint here. A
  // printed value is never cut (#3764): a longer one is a little smaller, and then widens the tile.
  const size = text.length > 5 ? 0.625 : small ? (printed && text.length > 4 ? 0.625 : 0.6875) : 0.9375;
  return (
    <span
      aria-label={postageStampLabel(stamp)}
      role="img"
      style={{
        display: "inline-flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        [printed ? "minWidth" : "width"]: small ? "2.25rem" : "3rem",
        height: small ? "2.5rem" : "3.5rem",
        padding: printed ? "0 0.1875rem" : "0 0.125rem",
        // The perforation.
        outline: `2px dotted var(--color-tag-${hue}-border)`,
        outlineOffset: "-1px",
        background: `var(--color-tag-${hue}-soft)`,
        color: `var(--color-tag-${hue})`,
        fontVariantNumeric: "tabular-nums",
        lineHeight: 1.15,
      }}
    >
      <span
        style={{
          fontSize: `${size}rem`,
          fontWeight: 700,
          ...(printed ? {} : { maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis" }),
          whiteSpace: "nowrap",
        }}
      >
        {text}
      </span>
      {printed && <span style={{ fontSize: "0.5625rem" }}>{stamp.currency}</span>}
    </span>
  );
}
