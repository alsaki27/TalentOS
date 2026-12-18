import type { EasyApplyCheck } from "@/lib/easyApply";

const platformNames: Record<EasyApplyCheck["platform"], string> = {
  linkedin: "LinkedIn",
  indeed: "Indeed",
  glassdoor: "Glassdoor",
  simplyhired: "SimplyHired",
};

export function EasyApplyBadge({ check }: { check?: EasyApplyCheck | null }) {
  if (check?.mode !== "native") return null;
  return <span className="badge badge-info" title={`Verified on ${platformNames[check.platform]}`}>Easy Apply</span>;
}
