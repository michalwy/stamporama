"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { DialogPrimaryButton, DialogSecondaryButton, LabelWithError } from "@/app/dialog-shell";
import {
  createCatalogVendorAction,
  updateCatalogVendorAction,
  deleteCatalogVendorAction,
  createCatalogNameAction,
  updateCatalogNameAction,
  deleteCatalogNameAction,
  createCatalogEditionAction,
  updateCatalogEditionAction,
  deleteCatalogEditionAction,
} from "@/app/actions/catalog";
import type { CatalogNameData, CatalogVendorData } from "@/lib/catalog";
import { formatRatioPercent, MIN_RATIO_SAMPLE } from "@/lib/realization-ratio";
import { STANDARD_CATALOGS, hasStandardVendor } from "@/lib/standard-catalogs";
import { Icon } from "@/app/icons";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  AddRowAction,
  DetailFacts,
  DetailForm,
  DetailPlaceholder,
  FieldNote,
  Fields,
  INPUT_STYLE,
  ListDetail,
  ListPane,
  ListRow,
  ListRows,
  RowName,
  countLabel,
  useTreeSelection,
} from "./list-detail";
import { CatalogAbbreviation } from "./catalog-abbreviation";
import { LoadStandardCatalogsDialog } from "./load-standard-catalogs-dialog";
import { catalogNodeId, catalogNodes, catalogPane, type CatalogNode } from "./catalog-tree-model";

const CURRENCIES = [
  "AUD", "BGN", "BRL", "CAD", "CHF", "CNY", "CZK", "DKK", "EUR", "GBP",
  "HRK", "HUF", "INR", "JPY", "KZT", "MXN", "NOK", "PLN", "RON", "RUB",
  "SEK", "TRY", "UAH", "USD", "ZAR",
];

const CURRENT_YEAR = new Date().getFullYear();

interface CatalogPanelProps {
  collectionId: string;
  initialTree: CatalogVendorData[];
}

/**
 * The catalogues as a tree beside the selected item's fields (#1471): vendors, their catalog names,
 * and each name's editions, three levels in one list. Any level can be selected and edited in the
 * pane; a vendor's pane adds a catalog name under it and a catalog name's pane adds an edition, so
 * an add always happens where its parent is on screen.
 */
export function CatalogPanel({ collectionId, initialTree }: CatalogPanelProps) {
  const router = useRouter();
  const refresh = () => router.refresh();
  const nodes = catalogNodes(initialTree);
  const sel = useTreeSelection(nodes.map(catalogNodeId));
  const pane = catalogPane(initialTree, sel.selection);
  const selectedId = pane.kind === "node" ? catalogNodeId(pane.node) : null;

  const [loading, setLoading] = useState(false);
  const allLoaded = STANDARD_CATALOGS.every((vendor) => hasStandardVendor(initialTree, vendor));
  const loadButton = (
    <DialogSecondaryButton onClick={() => setLoading(true)} disabled={allLoaded}>
      Load standard catalogs
    </DialogSecondaryButton>
  );

  const onSaved = (isNew: boolean) => () => {
    if (isNew) sel.expectCreated();
    refresh();
  };
  const onDeleted = () => {
    sel.cleared();
    refresh();
  };

  return (
    <>
      <AddRowAction
        label="Add vendor"
        onAdd={() => sel.startAdding()}
        before={
          allLoaded ? (
            <Tooltip content="Every standard vendor is already in your collection.">{loadButton}</Tooltip>
          ) : (
            loadButton
          )
        }
      />
      <ListDetail
        list={
          <ListPane
            caption={countLabel(initialTree.length, "vendor", "vendors")}
            hint="A vendor, the catalogues it publishes, and the editions of each you price from. Select any of them to edit it; a vendor adds catalogues and a catalogue adds editions."
            empty={initialTree.length === 0 && "No catalog vendors yet."}
          >
            <ListRows label="Catalogs">
              {nodes.map((node) => (
                <CatalogRow
                  key={catalogNodeId(node)}
                  node={node}
                  selected={selectedId === catalogNodeId(node)}
                  onSelect={() => sel.select(catalogNodeId(node))}
                />
              ))}
            </ListRows>
          </ListPane>
        }
        detail={
          pane.kind === "none" ? (
            <DetailPlaceholder>
              No catalog vendors yet. Load the standard ones, such as Michel, Scott and Fischer, or add
              your own.
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "0.5rem", marginTop: "1rem" }}>
                <DialogPrimaryButton type="button" onClick={() => setLoading(true)}>
                  Load standard catalogs
                </DialogPrimaryButton>
                <AddChildButton onClick={() => sel.startAdding()}>Add vendor</AddChildButton>
              </div>
            </DetailPlaceholder>
          ) : pane.kind === "new-vendor" ? (
            <DetailForm
              key="new"
              title="New vendor"
              isNew
              onSave={(fd) => createCatalogVendorAction(collectionId, fd)}
              onSaved={onSaved(true)}
              onCancelNew={sel.cancelAdding}
            >
              <VendorFields isNew />
            </DetailForm>
          ) : pane.kind === "new-name" ? (
            <DetailForm
              key={`new:${pane.vendor.id}`}
              title="New catalog name"
              context={pane.vendor.name}
              isNew
              onSave={(fd) => createCatalogNameAction(collectionId, pane.vendor.id, fd)}
              onSaved={onSaved(true)}
              onCancelNew={sel.cancelAdding}
            >
              <CatalogNameFields isNew vendorName={pane.vendor.name} vendorPercent={pane.vendor.manualPercent} />
            </DetailForm>
          ) : pane.kind === "new-edition" ? (
            <DetailForm
              key={`new:${pane.name.id}`}
              title="New edition"
              context={`${pane.vendor.name} › ${pane.name.name}`}
              isNew
              onSave={(fd) => createCatalogEditionAction(collectionId, pane.name.id, fd)}
              onSaved={onSaved(true)}
              onCancelNew={sel.cancelAdding}
            >
              <EditionFields isNew />
            </DetailForm>
          ) : pane.node.level === "vendor" ? (
            <DetailForm
              key={pane.node.vendor.id}
              title={pane.node.vendor.name}
              isNew={false}
              headerAction={
                <AddChildButton onClick={() => sel.startAdding(catalogNodeId(pane.node))}>
                  Add catalog name
                </AddChildButton>
              }
              onSave={(fd) => updateCatalogVendorAction(collectionId, catalogNodeId(pane.node), fd)}
              onSaved={onSaved(false)}
              remove={{
                title: "Delete vendor",
                message: (
                  <>
                    Delete vendor <strong>{pane.node.vendor.name}</strong>? This will also delete all
                    its catalog names and editions. This cannot be undone.
                  </>
                ),
                run: () => deleteCatalogVendorAction(collectionId, catalogNodeId(pane.node)),
                onDone: onDeleted,
              }}
            >
              <VendorFields
                defaultName={pane.node.vendor.name}
                defaultAbbreviation={pane.node.vendor.abbreviation}
                defaultManualPercent={pane.node.vendor.manualPercent}
              />
            </DetailForm>
          ) : pane.node.level === "name" ? (
            <DetailForm
              key={pane.node.name.id}
              title={pane.node.name.name}
              context={pane.node.vendor.name}
              isNew={false}
              headerAction={
                <AddChildButton onClick={() => sel.startAdding(catalogNodeId(pane.node))}>
                  Add edition
                </AddChildButton>
              }
              onSave={(fd) => updateCatalogNameAction(collectionId, catalogNodeId(pane.node), fd)}
              onSaved={onSaved(false)}
              remove={{
                title: "Delete catalog name",
                message: (
                  <>
                    Delete catalog name <strong>{pane.node.name.name}</strong>? All its editions will
                    also be deleted. This cannot be undone.
                  </>
                ),
                run: () => deleteCatalogNameAction(collectionId, catalogNodeId(pane.node)),
                onDone: onDeleted,
              }}
            >
              <CatalogNameFields
                defaultName={pane.node.name.name}
                defaultCurrency={pane.node.name.currency}
                defaultManualPercent={pane.node.name.manualPercent}
                vendorName={pane.node.vendor.name}
                vendorPercent={pane.node.vendor.manualPercent}
                learnedRatio={pane.node.name.learnedRatio}
              />
            </DetailForm>
          ) : (
            <DetailForm
              key={pane.node.edition.id}
              title={`Edition ${pane.node.edition.year}`}
              context={`${pane.node.vendor.name} › ${pane.node.name.name}`}
              isNew={false}
              onSave={(fd) => updateCatalogEditionAction(collectionId, catalogNodeId(pane.node), fd)}
              onSaved={onSaved(false)}
              remove={{
                title: "Delete edition",
                message: (
                  <>
                    Delete edition <strong>{pane.node.edition.year}</strong>? This cannot be undone.
                  </>
                ),
                run: () => deleteCatalogEditionAction(collectionId, catalogNodeId(pane.node)),
                onDone: onDeleted,
              }}
            >
              <EditionFields defaultYear={pane.node.edition.year} />
            </DetailForm>
          )
        }
      />
      {loading && (
        <LoadStandardCatalogsDialog
          collectionId={collectionId}
          existing={initialTree}
          onClose={() => setLoading(false)}
          onLoaded={() => {
            setLoading(false);
            refresh();
          }}
        />
      )}
    </>
  );
}

/** One item of the tree, indented by its level: a vendor with its abbreviation, a catalog name with
 *  its currency, an edition by its year. */
function CatalogRow({
  node,
  selected,
  onSelect,
}: {
  node: CatalogNode;
  selected: boolean;
  onSelect: () => void;
}) {
  if (node.level === "vendor") {
    return (
      <ListRow selected={selected} onSelect={onSelect}>
        <RowName strong>{node.vendor.name}</RowName>
        <CatalogAbbreviation>{node.vendor.abbreviation}</CatalogAbbreviation>
      </ListRow>
    );
  }
  if (node.level === "name") {
    return (
      <ListRow selected={selected} onSelect={onSelect} depth={1}>
        <RowName wrap>{node.name.name}</RowName>
        <span style={{ flexShrink: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
          {node.name.currency}
        </span>
      </ListRow>
    );
  }
  return (
    <ListRow selected={selected} onSelect={onSelect} depth={2}>
      <RowName>
        <span style={{ fontSize: "0.875rem", color: "var(--color-text-secondary)", fontWeight: 400 }}>
          Edition {node.edition.year}
        </span>
      </RowName>
    </ListRow>
  );
}

function AddChildButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <DialogSecondaryButton onClick={onClick}>
      <Icon name="add" size="sm" />
      &nbsp;{children}
    </DialogSecondaryButton>
  );
}

function VendorFields({
  defaultName,
  defaultAbbreviation,
  defaultManualPercent,
  isNew,
}: {
  defaultName?: string;
  defaultAbbreviation?: string;
  defaultManualPercent?: number | null;
  isNew?: boolean;
}) {
  return (
    <Fields>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 8rem", gap: "0.75rem" }}>
        <div>
          <LabelWithError htmlFor="f-vendor-name">Name</LabelWithError>
          <TextInput
            id="f-vendor-name"
            name="name"
            defaultValue={defaultName}
            placeholder="e.g. Michel"
            autoFocus={isNew}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <LabelWithError htmlFor="f-vendor-abbr">Abbreviation</LabelWithError>
          <TextInput
            id="f-vendor-abbr"
            name="abbreviation"
            defaultValue={defaultAbbreviation}
            placeholder="e.g. Mi"
            style={INPUT_STYLE}
          />
        </div>
      </div>
      {/* The vendor's percentage (#3049): said once for all its books, each of which may set its own. */}
      <ManualPercentField id="f-vendor-percent" defaultPercent={defaultManualPercent} placeholder="e.g. 15">
        What stamps sell for, as a percent of the catalogue price. Used by this vendor&rsquo;s catalogues that
        have none of their own.
      </ManualPercentField>
    </Fields>
  );
}

function CatalogNameFields({
  defaultName,
  defaultCurrency,
  defaultManualPercent,
  vendorName,
  vendorPercent,
  learnedRatio,
  isNew,
}: {
  defaultName?: string;
  defaultCurrency?: string;
  defaultManualPercent?: number | null;
  /** The vendor's percentage, which a book with none inherits (#3049). */
  vendorName?: string;
  vendorPercent?: number | null;
  learnedRatio?: CatalogNameData["learnedRatio"];
  isNew?: boolean;
}) {
  return (
    <Fields>
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 8rem", gap: "0.75rem" }}>
        <div>
          <LabelWithError htmlFor="f-name-name">Name</LabelWithError>
          <TextInput
            id="f-name-name"
            name="name"
            defaultValue={defaultName}
            placeholder="e.g. Michel Deutschland"
            autoFocus={isNew}
            style={INPUT_STYLE}
          />
        </div>
        <div>
          <LabelWithError htmlFor="f-name-currency">Currency</LabelWithError>
          <select
            id="f-name-currency"
            name="currency"
            defaultValue={defaultCurrency ?? "EUR"}
            style={INPUT_STYLE}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>
      {/* How far this catalogue overstates (#1828): the collector's estimate, used only while its
          own results are too few — so the learned figure stands beside it, to show when the data
          has overtaken the guess. */}
      <ManualPercentField
        id="f-name-percent"
        defaultPercent={defaultManualPercent}
        placeholder={vendorPercent ? `${vendorPercent} (${vendorName})` : "e.g. 15"}
      >
        What stamps sell for, as a percent of the catalogue price. Used until this catalogue has{" "}
        {MIN_RATIO_SAMPLE} results.
        {vendorPercent &&
          (defaultManualPercent
            ? ` Overrides ${vendorName}'s ${vendorPercent}%.`
            : ` Blank uses ${vendorName}'s ${vendorPercent}%.`)}
      </ManualPercentField>
      {learnedRatio && (
        <DetailFacts rows={[{ label: "Learned percentage", value: <LearnedPercentage learned={learnedRatio} /> }]} />
      )}
    </Fields>
  );
}

/** The manual percentage (#1828, a percent since #3773): the number, its `%`, and one line of hint. */
function ManualPercentField({
  id,
  defaultPercent,
  placeholder,
  children,
}: {
  id: string;
  defaultPercent?: number | null;
  placeholder: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <LabelWithError htmlFor={id}>Manual percentage</LabelWithError>
      <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
        <TextInput
          id={id}
          name="manualPercent"
          defaultValue={defaultPercent == null ? "" : String(defaultPercent)}
          placeholder={placeholder}
          inputMode="decimal"
          style={{ ...INPUT_STYLE, maxWidth: "8rem" }}
        />
        <span style={{ fontSize: "0.875rem", color: "var(--color-text-muted)" }}>%</span>
      </div>
      <FieldNote>{children}</FieldNote>
    </div>
  );
}

/** What the catalogue's own results say, in the words of the field above it, and whether they are used
 *  yet: below {@link MIN_RATIO_SAMPLE} the manual percentage still answers. */
function LearnedPercentage({ learned }: { learned: NonNullable<CatalogNameData["learnedRatio"]> }) {
  if (learned.ratio === null) return <>No recorded results yet</>;
  return (
    <>
      <strong>{formatRatioPercent(learned.ratio, "catalogue")}</strong> of the catalogue price, from {learned.n}{" "}
      {learned.n === 1 ? "result" : "results"}
      <FieldNote>
        {learned.n < MIN_RATIO_SAMPLE
          ? `Not used yet: it takes ${MIN_RATIO_SAMPLE} results.`
          : "Used instead of a manual percentage."}
      </FieldNote>
    </>
  );
}

function EditionFields({ defaultYear, isNew }: { defaultYear?: number; isNew?: boolean }) {
  return (
    <Fields>
      <div>
        <LabelWithError htmlFor="f-edition-year">Year</LabelWithError>
        <input
          id="f-edition-year"
          name="year"
          type="number"
          defaultValue={defaultYear ?? CURRENT_YEAR}
          min={1840}
          max={CURRENT_YEAR + 5}
          autoFocus={isNew}
          style={{ ...INPUT_STYLE, maxWidth: "8rem" }}
        />
      </div>
    </Fields>
  );
}
