"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import {
  DialogBody,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
} from "@/app/dialog-shell";
import { DIALOG_FOOTER_ACTIONS, DIALOG_FOOTER_LEADING } from "@/app/dialog-footer-style";
import { loadStandardCatalogsAction } from "@/app/actions/catalog";
import { Icon } from "@/app/icons";
import { CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";
import {
  STANDARD_CATALOGS,
  hasStandardVendor,
  type StandardCatalogVendor,
} from "@/lib/standard-catalogs";
import { CatalogAbbreviation } from "./catalog-abbreviation";
import { countLabel } from "./list-detail";

const ROW_PADDING = { block: "0.625rem", inline: "0.875rem" };

type Ticked = Readonly<Record<string, ReadonlySet<string>>>;

/**
 * *Load standard catalogs* (#3607): the usual vendors with their main books, everything the
 * collection does not have ticked as it opens. A vendor's checkbox ticks or clears all its books and
 * is mixed while only some are; its row opens to choose them one by one. A vendor already in the
 * collection is locked, since loading never touches what is there.
 */
export function LoadStandardCatalogsDialog({
  collectionId,
  existing,
  onClose,
  onLoaded,
}: {
  collectionId: string;
  existing: readonly { name: string; abbreviation: string }[];
  onClose: () => void;
  onLoaded: () => void;
}) {
  const [ticked, setTicked] = useState<Ticked>(() =>
    Object.fromEntries(
      STANDARD_CATALOGS.map((v) => [v.name, new Set(hasStandardVendor(existing, v) ? [] : v.books)])
    )
  );
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const picks = STANDARD_CATALOGS.map((v) => ({
    vendor: v.name,
    books: v.books.filter((book) => ticked[v.name].has(book)),
  })).filter((pick) => pick.books.length > 0);
  const bookCount = picks.reduce((sum, pick) => sum + pick.books.length, 0);

  function tick(vendor: StandardCatalogVendor, books: readonly string[], on: boolean) {
    setTicked((current) => {
      const next = new Set(current[vendor.name]);
      for (const book of books) {
        if (on) next.add(book);
        else next.delete(book);
      }
      return { ...current, [vendor.name]: next };
    });
  }

  function toggleOpen(name: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  }

  function load() {
    setError(null);
    startTransition(async () => {
      const result = await loadStandardCatalogsAction(collectionId, picks);
      if (result.status === "success") onLoaded();
      else if (result.status === "error") setError(result.message);
    });
  }

  return (
    <DialogShell
      title="Load standard catalogs"
      onClose={onClose}
      maxWidth="44rem"
      dismissable={!isPending}
    >
      <DialogBody>
        <p style={{ margin: "0 0 0.875rem", fontSize: "0.875rem", color: "var(--color-text-secondary)" }}>
          Vendors and their main books, without prices. You add the editions you own.
        </p>
        <ul
          aria-label="Standard catalogs"
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            border: "1px solid var(--color-border)",
            borderRadius: "0.75rem",
            overflow: "hidden",
          }}
        >
          {STANDARD_CATALOGS.map((vendor, i) => (
            <VendorRow
              key={vendor.name}
              vendor={vendor}
              first={i === 0}
              present={hasStandardVendor(existing, vendor)}
              ticked={ticked[vendor.name]}
              open={open.has(vendor.name)}
              disabled={isPending}
              onTick={(books, on) => tick(vendor, books, on)}
              onToggleOpen={() => toggleOpen(vendor.name)}
            />
          ))}
        </ul>
      </DialogBody>
      <DialogFooter error={error}>
        <span
          aria-live="polite"
          style={{ ...DIALOG_FOOTER_LEADING, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}
        >
          {bookCount === 0
            ? "Nothing ticked"
            : `${countLabel(picks.length, "vendor", "vendors")}, ${countLabel(bookCount, "book", "books")}`}
        </span>
        <div style={DIALOG_FOOTER_ACTIONS}>
          <DialogSecondaryButton onClick={onClose} disabled={isPending}>
            Cancel
          </DialogSecondaryButton>
          <DialogPrimaryButton
            type="button"
            data-autofocus
            onClick={load}
            disabled={isPending || bookCount === 0}
          >
            {isPending ? "Loading…" : "Load"}
          </DialogPrimaryButton>
        </div>
      </DialogFooter>
    </DialogShell>
  );
}

function VendorRow({
  vendor,
  first,
  present,
  ticked,
  open,
  disabled,
  onTick,
  onToggleOpen,
}: {
  vendor: StandardCatalogVendor;
  first: boolean;
  present: boolean;
  ticked: ReadonlySet<string>;
  open: boolean;
  disabled: boolean;
  onTick: (books: readonly string[], on: boolean) => void;
  onToggleOpen: () => void;
}) {
  const all = ticked.size === vendor.books.length;
  const mixed = ticked.size > 0 && !all;
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = mixed;
  }, [mixed]);

  const name = (
    <>
      <span
        style={{
          fontSize: "0.9375rem",
          fontWeight: present ? 500 : 600,
          color: present ? "var(--color-text-muted)" : "var(--color-text-primary)",
        }}
      >
        {vendor.name}
      </span>
      <CatalogAbbreviation>{vendor.abbreviation}</CatalogAbbreviation>
    </>
  );
  const note = { marginLeft: "auto", fontSize: "0.8125rem", color: "var(--color-text-muted)" };
  const rest = {
    flex: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: "0.625rem",
    padding: `${ROW_PADDING.block} ${ROW_PADDING.inline} ${ROW_PADDING.block} 0.3125rem`,
  };

  return (
    <li style={{ borderTop: first ? undefined : "1px solid var(--color-border)" }}>
      <div style={{ display: "flex", alignItems: "stretch" }}>
        <CheckCell
          disabled={present || disabled}
          style={{ paddingLeft: ROW_PADDING.inline, paddingRight: "0.3125rem" }}
        >
          <input
            ref={box}
            type="checkbox"
            aria-label={vendor.name}
            checked={all}
            disabled={present || disabled}
            onChange={() => onTick(vendor.books, !all)}
          />
        </CheckCell>
        {present ? (
          <div style={rest}>
            {name}
            <span style={note}>Already in your collection</span>
          </div>
        ) : (
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggleOpen}
            style={{
              ...rest,
              background: "none",
              border: "none",
              font: "inherit",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            {name}
            <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>{vendor.currency}</span>
            <span style={note}>
              {all ? "" : `${ticked.size} of `}
              {countLabel(vendor.books.length, "book", "books")}
            </span>
            <span
              aria-hidden="true"
              style={{
                display: "inline-flex",
                color: "var(--color-text-muted)",
                transform: open ? "rotate(180deg)" : undefined,
              }}
            >
              <Icon name="caret" size="sm" />
            </span>
          </button>
        )}
      </div>
      {open && !present && (
        <div
          role="group"
          aria-label={`${vendor.name} books`}
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(min(17rem, 100%), 1fr))",
            gap: "0.375rem 1.25rem",
            padding: "0.125rem 0.875rem 0.875rem 2.375rem",
          }}
        >
          {vendor.books.map((book) => (
            <label
              key={book}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "0.5rem",
                fontSize: "0.875rem",
                color: "var(--color-text-secondary)",
                cursor: disabled ? "default" : "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={ticked.has(book)}
                disabled={disabled}
                onChange={(e) => onTick([book], e.target.checked)}
                style={{ marginTop: "0.1875rem", flexShrink: 0 }}
              />
              {book}
            </label>
          ))}
        </div>
      )}
    </li>
  );
}
