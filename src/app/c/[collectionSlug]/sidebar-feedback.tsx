"use client";

import { Icon } from "@/app/icons";
import { ReportProblem } from "@/app/feedback/report-problem";
import { NEW_ISSUE_URL } from "@/lib/source-code";
import { Tooltip, type TooltipPlacement } from "./shared/tooltip";
import { railIconButtonStyle } from "./sidebar-rail-style";

/**
 * The sidebar's way to say something about the app itself, as an icon among the footer's. Where the
 * installation takes in-app feedback it is *Report a problem* (#2720), which opens the dialog and
 * sends the screen's address and the browser along. Where it does not (#3477), a plain link to the
 * project's new-issue page, with nothing filled in: what goes on a public page is the person's to
 * write. `noreferrer`, because this address names their collection.
 */
export function SidebarFeedback({
  collectionSlug,
  enabled,
  placement,
  size,
}: {
  collectionSlug: string;
  /** Whether this installation takes in-app feedback (`feedbackEnabled`). */
  enabled: boolean;
  placement?: TooltipPlacement;
  size?: string;
}) {
  if (!enabled) {
    const label = "Report an issue on GitHub";
    return (
      <Tooltip content={label} placement={placement}>
        <a
          href={NEW_ISSUE_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={label}
          style={railIconButtonStyle(false, size)}
        >
          <Icon name="feedback" />
        </a>
      </Tooltip>
    );
  }
  return (
    <ReportProblem collectionSlug={collectionSlug}>
      {(open) => (
        <Tooltip content="Report a problem" placement={placement}>
          <button type="button" aria-label="Report a problem" onClick={open} style={railIconButtonStyle(false, size)}>
            <Icon name="feedback" />
          </button>
        </Tooltip>
      )}
    </ReportProblem>
  );
}
