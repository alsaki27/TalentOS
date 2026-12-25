export type SchemaStatus = "present" | "partial" | "missing" | "not_checkable";

export interface SchemaPresence {
  generatedAt: string;
  migrations: { file: string; status: SchemaStatus; missing: string[] }[];
}
