import { errorReporter } from "@/lib/platform/error-reporter";
import { BROWSER_ERRORS_MARKER } from "./browser-errors";

/**
 * Says on a page of somebody signed in that this installation takes the errors of its browser (#3674), where it
 * does. **Never on a page opened from a share link, at sign-in or at registration**: those report nothing.
 */
export function BrowserErrorMarker() {
  return errorReporter() ? <meta name={BROWSER_ERRORS_MARKER} content="on" /> : null;
}
