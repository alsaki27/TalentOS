export interface EasyApplyCheck {
  platform: "linkedin" | "indeed" | "glassdoor" | "simplyhired";
  mode: "native" | "external" | "closed";
  checkedAt: string;
}

export function isEasyApplyTagsEnabled(): boolean {
  return process.env.EASY_APPLY_TAGS_ENABLED === "true";
}
