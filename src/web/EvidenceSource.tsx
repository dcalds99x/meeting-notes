import type { Evidence } from "../shared/types";

/** What backs an owner or deadline: the transcript excerpt or the mark of a manual value. */
export function EvidenceSource({ evidence }: { evidence: Evidence | null }) {
  return (
    <>
      {evidence?.source === "manual" && <span className="badge">entered manually</span>}
      {evidence?.quote && <q>{evidence.quote}</q>}
    </>
  );
}
