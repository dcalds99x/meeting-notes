import type { Item, ItemStatus } from "../shared/types";

export const STATUS_LABELS: Record<ItemStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  discarded: "Discarded",
};

/** A folded item: only what helps to recognize it. The spaces separate the parts for screen readers. */
export function ItemRow({ item, onOpen }: { item: Item; onOpen: () => void }) {
  const unconfirmed = item.origin === "ai" && !item.confirmed && item.status !== "discarded";
  const details = [item.owner?.value, item.deadline?.value].filter(Boolean).join(", ");
  return (
    <button type="button" className={`line item ${item.status}`} aria-expanded={false} onClick={onOpen}>
      <span className="mark" role="img" aria-label={STATUS_LABELS[item.status]}>
        {item.status === "approved" && "✓"}
        {item.status === "discarded" && "–"}
      </span>{" "}
      <span className="name">{item.title}</span>{" "}
      {(unconfirmed || details) && (
        <span className={unconfirmed ? "meta warn" : "meta"}>{unconfirmed ? "Unconfirmed" : details}</span>
      )}
    </button>
  );
}
