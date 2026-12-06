import { describe, expect, it } from "vitest";
import raw from "../data/service-usage.json";
import { analyse, changeDirection, cleanRecords, dailyHistory } from "./usage";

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

  it("keeps small movements stable and puts reports on Watch without raising an alert", () => {
    const { alerts, services } = analyse(rows);
    for (const name of ["ledger", "payments-api", "web-gateway"]) {
      expect(services.find((row) => row.service === name)?.status).toBe("stable");
    }
    expect(services.find((row) => row.service === "reports")?.status).toBe("watch");
    expect(alerts.map((row) => row.service)).toEqual(["search"]);
  });

  it.each([
    { previousErrors: 100, currentErrors: 110, previousP95: 100, currentP95: 100, status: "stable" },
    { previousErrors: 50, currentErrors: 59, previousP95: 100, currentP95: 100, status: "stable" },
    { previousErrors: 100, currentErrors: 115, previousP95: 100, currentP95: 100, status: "watch" },
    { previousErrors: 100, currentErrors: 100, previousP95: 300, currentP95: 325, status: "stable" },
    { previousErrors: 100, currentErrors: 100, previousP95: 100, currentP95: 124, status: "stable" },
    { previousErrors: 100, currentErrors: 100, previousP95: 100, currentP95: 125, status: "watch" },
  ])("requires both Watch thresholds for $previousErrors → $currentErrors errors and $previousP95 → $currentP95 ms",
    ({ previousErrors, currentErrors, previousP95, currentP95, status }) => {
      const sample = rows.filter((row) => row.service === "auth-api").map((row) => {
        const recent = row.date >= "2026-10-24";
        return { ...row, requests: 10_000, errors: recent ? currentErrors : previousErrors, p95_ms: recent ? currentP95 : previousP95 };
      });
      expect(analyse(sample).services[0].status).toBe(status);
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

it("uses neutral change indicators inside the noise bands", () => {
  expect([-0.0005, -0.00049, 0, 0.00049, 0.0005].map((value) => changeDirection(value, "errorRate")))
    .toEqual(["down", "flat", "flat", "flat", "up"]);
  expect([-5, -4.9, 0, 4.9, 5].map((value) => changeDirection(value, "latency")))
    .toEqual(["down", "flat", "flat", "flat", "up"]);
});

it("includes the missing web-gateway date in the daily history", () => {
  const gateway = rows.filter((row) => row.service === "web-gateway");
  const history = dailyHistory(gateway, "2026-10-01", "2026-10-30");
  expect(history).toHaveLength(30);
  expect(history.slice(10, 13).map(({ date }) => date))
    .toEqual(["2026-10-20", "2026-10-19", "2026-10-18"]);
  expect(history.filter((day) => day.rows.length === 0)).toEqual([{ date: "2026-10-19", rows: [] }]);
});
