"use client";

import { useState, useTransition } from "react";
import { setFeedbackMailAction } from "@/app/actions/my-feedback";
import { useToast } from "@/app/toast-provider";
import { Tooltip } from "../shared/tooltip";

/** Whether the person is told by mail about their reports (#3643). It is theirs and not the collection's, as
 *  the list beside it is. */
export function FeedbackMailSwitch({ initial }: { initial: boolean }) {
  // What is stored, tracked here: the page is not rendered again when it is saved.
  const [on, setOn] = useState(initial);
  const [saving, startSaving] = useTransition();
  const { toast } = useToast();

  function save(next: boolean) {
    setOn(next);
    startSaving(async () => {
      const result = await setFeedbackMailAction(next);
      if (result.status === "success") return;
      setOn(!next);
      toast({ message: result.message, tone: "error" });
    });
  }

  return (
    <Tooltip
      placement="bottom"
      content="One mail when Support has written to you or a report is done, to your account's address. It never quotes the report or the answer."
    >
      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          fontSize: "0.875rem",
          color: "var(--color-text-secondary)",
          whiteSpace: "nowrap",
          cursor: "pointer",
        }}
      >
        <input type="checkbox" checked={on} disabled={saving} onChange={(event) => save(event.target.checked)} />
        Email me about my feedback
      </label>
    </Tooltip>
  );
}
