"use client";

/** Asked wherever a sale goes whose letter carries postage stamps (#3746): back in stock, or used up all
 *  the same, as on a letter that was sent. */
export function ReturnStampsBox({
  count,
  checked,
  onChange,
  disabled,
}: {
  count: number;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean | undefined;
}) {
  return (
    <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      {count === 1 ? "Put its postage stamp back in stock" : `Put its ${count} postage stamps back in stock`}
    </label>
  );
}
