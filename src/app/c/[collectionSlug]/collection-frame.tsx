"use client";

import type { ReactNode } from "react";
import { useSelectedLayoutSegment } from "next/navigation";
import { DeskCollectionMemory } from "./desk-collection-memory";

/**
 * The collection's chrome: the desktop sidebar beside the screen — except under `phone/`, whose
 * screens are drawn without it (#2002, ADR-0072), each in a `PhoneScreen` of its own.
 *
 * The one place the collection layout tells the two apart, and it asks the router which segment is
 * open rather than a path prefix: the layout is handed `params`, never the address. The sidebar
 * arrives already rendered and is simply not placed on a phone screen, so it costs a phone nothing —
 * the notification centre's query inside it never mounts.
 *
 * The phone screens still sit inside the layout's providers: one query client and the same
 * collection checks, rather than a second copy of them on a path of their own.
 *
 * It is also where a desk screen remembers its collection as the one signing in opens (#2765), for
 * the same reason: this is the one place that knows a screen is the desk's and not the phone's.
 */
export function CollectionFrame({
  collectionSlug,
  sidebar,
  corner,
  children,
}: {
  collectionSlug: string;
  sidebar: ReactNode;
  /** What floats over every desktop screen — the panel of card scans being added (#2099). Not on a
   * phone screen, which adds no card scans. */
  corner: ReactNode;
  children: ReactNode;
}) {
  if (useSelectedLayoutSegment() === "phone") return children;

  return (
    <div
      style={{
        display: "flex",
        minHeight: "100vh",
        background: "var(--color-bg-page)",
      }}
    >
      <DeskCollectionMemory collectionSlug={collectionSlug} />
      {sidebar}
      <main style={{ flex: 1, minWidth: 0 }}>{children}</main>
      {corner}
    </div>
  );
}
