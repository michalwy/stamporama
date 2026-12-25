"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { MyFeedbackPage } from "@/app/api/my-feedback/route";
import type { MyFeedbackReport } from "@/app/api/my-feedback/[reportId]/route";
import { MY_FEEDBACK_KEY } from "@/app/feedback/my-feedback-key";

// The person's own reports. The other side may write at any time, so both are read again on coming back
// to the tab.

export function useMyFeedbackInfinite() {
  return useInfiniteQuery<MyFeedbackPage>({
    queryKey: [...MY_FEEDBACK_KEY, "list"],
    queryFn: async ({ pageParam }) => {
      const res = await fetch(`/api/my-feedback?${new URLSearchParams({ cursor: pageParam as string })}`);
      if (!res.ok) throw new Error("Failed to fetch your reports");
      return res.json();
    },
    initialPageParam: "0",
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchOnWindowFocus: true,
  });
}

export function useMyFeedbackReport(reportId: string) {
  return useQuery<MyFeedbackReport>({
    queryKey: [...MY_FEEDBACK_KEY, "report", reportId],
    queryFn: async () => {
      const res = await fetch(`/api/my-feedback/${encodeURIComponent(reportId)}`);
      if (!res.ok) throw new Error("Failed to fetch the report");
      return res.json();
    },
    refetchOnWindowFocus: true,
  });
}
