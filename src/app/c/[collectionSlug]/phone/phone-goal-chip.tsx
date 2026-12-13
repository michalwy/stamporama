import type { CSSProperties } from "react";
import { GOAL_STATUS_CHIP } from "@/lib/collecting-goal-mark-rules";
import type { PhoneGoalRowMark } from "@/lib/phone-goal-view";
import { Icon } from "@/app/icons";

/**
 * A phone row's **goal chip** (#3129): what the collecting goals make of the stamp — *Goal:
 * missing*, *looking for better*, *no certificate*, *fine* — in the colour the desk's goal mark
 * wears for that status (`GOAL_STATUS_CHIP`). Beside *Wanted*, never merged with it. The words are
 * `phoneGoalRowMark`'s; the caller passes its own chip base so the chip sits on the row's line.
 */
export function PhoneGoalChip({ mark, style }: { mark: PhoneGoalRowMark; style: CSSProperties }) {
  const tone = GOAL_STATUS_CHIP[mark.status];
  return (
    <span
      data-goal-status={mark.status}
      style={{
        ...style,
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        background: tone.background,
        color: tone.color,
        border: `1px ${mark.status === "missing" ? "dashed" : "solid"} ${tone.border}`,
      }}
    >
      <Icon name="goals" size="sm" />
      {mark.text}
    </span>
  );
}
