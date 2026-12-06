import { describe, expect, it } from "vitest";
import raw from "../data/service-usage.json";
import { analyse, cleanRecords } from "./usage";

const { rows, issues, coverage } = cleanRecords(raw);

describe("cleanRecords", () => {
  it("removes the duplicate payments record", () => {
    const payments = rows.filter((row) => row.date === "2026-10-12" && row.service === "payments-api");
    expect(payments).toHaveLength(1);
    expect(payments[0].requests).toBe(92_895);
    expect(coverage).toEqual({
      expectedRows: 240,
      observedRows: 239,
      rowsWithLatency: 237,
      rowsWithCost: 238,
    });
  });

  it("excludes the mislabelled row and records the open web-gateway gap", () => {
    const october19 = rows.filter((row) => row.date === "2026-10-19");
    expect(october19).toHaveLength(7);
    expect(october19.find((row) => row.service === "payments-api")?.requests).toBe(95_398);
    expect(october19.some((row) => row.service === "web-gateway" || row.service === "Payments-API")).toBe(false);
    expect(issues).toContainEqual({
      date: "2026-10-19",
      service: "Payments-API",
      detail: expect.stringContaining("looks like web-gateway"),
    });
    expect(issues).toContainEqual({
      date: "2026-10-19",
      service: "web-gateway",
      detail: expect.stringContaining("No usable observation"),
    });
  });

  it("changes negative cost to null and preserves the other metrics", () => {
    expect(rows.find((row) => row.date === "2026-10-09" && row.service === "search"))
      .toMatchObject({ cost_usd: null, requests: 273_809, errors: 1695, p95_ms: 248 });
  });

  it("keeps both records with missing p95 latency", () => {
    expect(rows.filter((row) => row.p95_ms === null).map(({ date, service }) => [date, service]))
      .toEqual([["2026-10-05", "media-resize"], ["2026-10-15", "auth-api"]]);
  });
});

describe("analyse", () => {
  it("flags search and puts the largest error-rate increase first", () => {
    const { alerts, cards, services } = analyse(rows);
    expect(cards.currentWindow).toEqual({ start: "2026-10-24", end: "2026-10-30" });
    expect(cards.previousWindow).toEqual({ start: "2026-10-17", end: "2026-10-23" });
    expect(cards.attention).toEqual({ count: 1, names: ["search"] });
    expect(services[0].service).toBe("search");
    expect(alerts[0]).toMatchObject({
      service: "search",
      status: "getting worse",
      reasons: ["errorRate", "latency"],
      current: { medianP95Ms: 1102 },
      previous: { medianP95Ms: 264 },
    });
    expect(alerts[0].current.errorRate).toBeCloseTo(42_156 / 1_564_182, 8);
  });

  it("keeps a stable service out of alerts and scopes the cards to it", () => {
    const { alerts, cards, services } = analyse(rows, { service: "auth-api" });
    expect(alerts.some((alert) => alert.service === "auth-api")).toBe(false);
    expect(cards.attention).toEqual({ count: 0, names: [] });
    expect(cards.spend.coverage).toEqual({ current: 7, previous: 7, matchedRows: 7, expectedRows: 7 });
    expect(services.find((row) => row.service === "auth-api")).toMatchObject({ status: "stable" });
  });

  it("keeps alerts and the worst-first service table global when a filter is applied", () => {
    const all = analyse(rows);
    const filtered = analyse(rows, { service: "auth-api" });
    expect(filtered.alerts).toEqual(all.alerts);
    expect(filtered.alerts.map((alert) => alert.service)).toEqual(["search"]);
    expect(filtered.services).toEqual(all.services);
  });

  it("marks a service with fewer than five days in either window as insufficient", () => {
    const { alerts, services } = analyse(rows, { service: "search", endDate: "2026-10-10" });
    expect(services.find((row) => row.service === "search"))
      .toMatchObject({ status: "insufficient data", errorRateChange: null });
    expect(alerts).toEqual([]);
  });

  it("compares spend over matched service-days and withholds the change for an incomplete selection", () => {
    expect(analyse(rows).cards.spend).toMatchObject({
      currentUsd: 3974.71,
      previousUsd: 3776.71,
      changeUsd: 57.55,
      coverage: { current: 56, previous: 55, matchedRows: 55, expectedRows: 56 },
    });
    expect(analyse(rows, { service: "web-gateway" }).cards.spend).toMatchObject({
      changeUsd: null,
      coverage: { current: 7, previous: 6, matchedRows: 6, expectedRows: 7 },
    });
  });
});
