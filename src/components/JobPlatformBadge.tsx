import { JOB_PLATFORM_REGISTRY } from "@/lib/jobPlatformClassifier";

export interface JobPlatformFields {
  listing_platform_id?: string | null;
  listing_platform_status?: string | null;
  listing_platform_source?: string | null;
  application_platform_id?: string | null;
  application_platform_status?: string | null;
}

const labels = new Map(JOB_PLATFORM_REGISTRY.map((platform) => [platform.key, platform.label]));

export function listingPlatformLabel(id?: string | null) {
  return (id && labels.get(id)) || "Platform unknown";
}

export function JobPlatformBadge({ job, compact = false }: { job: JobPlatformFields | null | undefined; compact?: boolean }) {
  const value = job ?? {};
  const listing = listingPlatformLabel(value.listing_platform_id);
  const fallback = value.listing_platform_status === "fallback" || value.listing_platform_status === "unknown" || !value.listing_platform_id;
  const destination = value.application_platform_id ? listingPlatformLabel(value.application_platform_id) : null;
  const destinationOnlyPosting = value.application_platform_status === "posting_host_only";
  const destinationHint = value.application_platform_status === "hint" || destinationOnlyPosting;
  const destinationUnknown = value.application_platform_status === "unclassified";

  return <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 5 }}>
    <span className={`badge${fallback ? " badge-warning" : ""}`} title={value.listing_platform_source === "manual_override" ? "Platform set manually" : `Listing platform · ${value.listing_platform_status || "legacy unknown"}`}>
      {compact ? listing : `Listing: ${listing}`}
    </span>
    {destination && destinationHint && <span className="badge" title={destinationOnlyPosting
      ? "Destination hint inferred from the posting host only; this is not verified."
      : "Destination hint inferred from the application link; this is not verified."}>
      {destinationOnlyPosting ? `Posting host: ${destination}` : `Destination hint: ${destination}`}
    </span>}
    {destinationUnknown && <span className="badge badge-warning" title="The application link does not match a registered platform; its destination is not verified.">Destination unclassified</span>}
  </span>;
}
