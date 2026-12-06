import raw from "../data/service-usage.json";
import { analyse, cleanRecords } from "./usage";

const { rows, issues, coverage } = cleanRecords(raw);
export const serviceIds = [...new Set(rows.map((row) => row.service))].sort();

export function usageSnapshot(service?: string) {
  return {
    ...analyse(rows, { service }),
    daily: service === undefined ? rows : rows.filter((row) => row.service === service),
    issues,
    coverage,
  };
}

export type UsageSnapshot = ReturnType<typeof usageSnapshot>;
