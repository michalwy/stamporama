"use client";

import type { CertificateStatusData } from "@/lib/certificate-statuses";
import type { StampConditionData } from "@/lib/conditions";
import type { CompareCopyDetails, CompareLine } from "@/lib/held-copies";
import {
  CertificateStatusChip,
  ConditionChip,
} from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import { FaultChip } from "@/app/c/[collectionSlug]/shared/fault-chip";
import { TagChip } from "@/app/c/[collectionSlug]/shared/tag-chip";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";

/** How many fault or tag chips a line draws before it says *+N* (#3012): the line is one row high
 * in both columns, so a long list is cut rather than wrapped out of line with the other side. */
const CHIPS_ON_A_LINE = 3;

const LINES: { key: CompareLine; label: string }[] = [
  { key: "condition", label: "Condition" },
  { key: "certificate", label: "Certificate" },
  { key: "format", label: "Format" },
  { key: "faults", label: "Faults" },
  { key: "tags", label: "Tags" },
  { key: "location", label: "Location" },
];

/**
 * One side's **details** in *Compare with the copies you hold* (#3012): the piece as the
 * identification has answered it so far, or the held copy in the viewer as it is filed.
 *
 * Both sides draw the same six lines in the same order, each exactly one line high — a line with
 * nothing on it says *None* rather than going — so the two panels read across, line by line. A line
 * that differs from the other side is tinted (`differing`); the tint says only *these differ*, never
 * which is better (#1207). Read-only: the piece is edited in the identification, the copy on its own
 * page.
 *
 * **Only the lines that differ, unless asked for all** (#3014): with `onlyDiffering` the panel draws
 * just the lines `differing` names — the same ones on both sides, so the two stay level — and, when
 * none differ, one line saying so. The location is never one of them (a held copy is always filed
 * elsewhere), so it shows only with every line.
 */
export function CompareDetails({
  collectionId,
  details,
  conditions,
  certificateStatuses,
  differing,
  onlyDiffering = false,
  label,
}: {
  collectionId: string;
  details: CompareCopyDetails;
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  differing: ReadonlySet<CompareLine>;
  /** Draw only the lines in `differing` (#3014). */
  onlyDiffering?: boolean;
  /** The panel's accessible name. */
  label: string;
}) {
  const condition = conditions.find((c) => c.id === details.conditionId);
  const certificate = details.certificateStatusId
    ? certificateStatuses.find((c) => c.id === details.certificateStatusId)
    : undefined;

  const value = (key: CompareLine): React.ReactNode => {
    switch (key) {
      case "condition":
        return details.conditionId ? (
          <>
            <ConditionChip
              collectionId={collectionId}
              conditionId={details.conditionId}
              label={condition ? condition.abbreviation || condition.name : "?"}
            />
            {condition && <Text>{condition.name}</Text>}
          </>
        ) : (
          <None>Not chosen yet</None>
        );
      case "certificate":
        return certificate ? (
          <>
            <CertificateStatusChip
              collectionId={collectionId}
              certificateStatusId={certificate.id}
              label={certificate.abbreviation || certificate.name}
              tooltip={certificate.name}
            />
            <Text>{certificate.name}</Text>
          </>
        ) : (
          <None />
        );
      case "format":
        return <Text>{details.format ?? "Single"}</Text>;
      case "faults":
        return (
          <Chips
            items={details.faults}
            kind="Faults"
            draw={(f) => <FaultChip key={f.id} fault={f} size="row" />}
          />
        );
      case "tags":
        return (
          <Chips
            items={details.tags}
            kind="Tags"
            draw={(t) => <TagChip key={t.id} tag={t} size="row" />}
          />
        );
      case "location":
        return details.location ? <Text>{details.location}</Text> : <None />;
    }
  };

  return (
    <dl
      aria-label={label}
      data-testid="compare-details"
      style={{
        margin: "0 0 0.625rem",
        border: "1px solid var(--color-border)",
        borderRadius: "0.5rem",
        overflow: "hidden",
        background: "var(--color-bg-page)",
      }}
    >
      {onlyDiffering && differing.size === 0 && (
        <div
          data-line="same"
          style={{
            display: "flex",
            alignItems: "center",
            height: "1.875rem",
            padding: "0 0.75rem",
            fontSize: "0.8125rem",
            color: "var(--color-text-muted)",
          }}
        >
          Same condition, certificate, format, faults and tags
        </div>
      )}
      {LINES.filter(({ key }) => !onlyDiffering || differing.has(key)).map(
        ({ key, label: name }, i) => {
          const differs = differing.has(key);
          return (
            <div
              key={key}
              data-line={key}
              data-differs={differs || undefined}
              style={{
                display: "grid",
                gridTemplateColumns: "6rem minmax(0, 1fr)",
                alignItems: "center",
                height: "1.875rem",
                padding: "0 0.75rem",
                borderTop: i > 0 ? "1px solid var(--color-border)" : undefined,
                background: differs ? "var(--color-warning-soft)" : undefined,
              }}
            >
              <dt
                style={{
                  fontSize: "0.75rem",
                  color: "var(--color-text-secondary)",
                }}
              >
                {name}
                {differs && (
                  <Tooltip content="Differs from the other side">
                    <span
                      aria-label="differs"
                      style={{
                        color: "var(--color-warning)",
                        marginLeft: "0.25rem",
                      }}
                    >
                      •
                    </span>
                  </Tooltip>
                )}
              </dt>
              <dd
                style={{
                  margin: 0,
                  minWidth: 0,
                  display: "flex",
                  alignItems: "center",
                  gap: "0.375rem",
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  fontSize: "0.8125rem",
                  color: "var(--color-text-primary)",
                }}
              >
                {value(key)}
              </dd>
            </div>
          );
        },
      )}
    </dl>
  );
}

function Text({ children }: { children: React.ReactNode }) {
  return (
    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
      {children}
    </span>
  );
}

function None({ children = "None" }: { children?: React.ReactNode }) {
  return <span style={{ color: "var(--color-text-muted)" }}>{children}</span>;
}

/** A line of chips, cut after {@link CHIPS_ON_A_LINE} with the rest named in a *+N* tooltip. */
function Chips<T extends { id: string; name: string }>({
  items,
  kind,
  draw,
}: {
  items: T[];
  kind: string;
  draw: (item: T) => React.ReactNode;
}) {
  if (items.length === 0) return <None />;
  const shown = items.slice(0, CHIPS_ON_A_LINE);
  const rest = items.slice(CHIPS_ON_A_LINE);
  return (
    <>
      {shown.map(draw)}
      {rest.length > 0 && (
        <Tooltip content={`${kind}: ${items.map((i) => i.name).join(", ")}`}>
          <span
            style={{
              fontSize: "0.75rem",
              color: "var(--color-text-secondary)",
            }}
          >
            +{rest.length}
          </span>
        </Tooltip>
      )}
    </>
  );
}
