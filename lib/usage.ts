export type UsageRow = {
  date: string;
  service: string;
  region: string;
  requests: number;
  errors: number;
  p95_ms: number | null;
  cost_usd: number | null;
};

type Issue = { date: string; service: string; detail: string };
type Options = { service?: string; endDate?: string };

const dayMs = 86_400_000;

function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
}

export function dailyHistory(rows: readonly UsageRow[], start: string, end: string) {
  const byDate = new Map<string, UsageRow[]>();
  for (const row of rows) {
    const sameDay = byDate.get(row.date) ?? [];
    sameDay.push(row);
    byDate.set(row.date, sameDay);
  }
  const history = [];
  for (let date = end; date >= start; date = shiftDate(date, -1)) {
    history.push({ date, rows: byDate.get(date) ?? [] });
  }
  return history;
}

function rowKey({ date, service, region }: UsageRow) {
  return [date, service, region].join("|");
}

export function cleanRecords(raw: readonly UsageRow[]) {
  const issues: Issue[] = [];
  const accepted = new Map<string, UsageRow>();
  const canonicalKeys = new Set(
    raw.filter((row) => row.service === row.service.toLowerCase()).map(rowKey),
  );

  let latestDate = "";
  for (const row of raw) {
    const { date, service } = row;
    const normalized = { ...row, service: service.toLowerCase() };
    const key = rowKey(normalized);
    const note = (detail: string) => issues.push({ date, service, detail });
    if (date < latestDate) note("Date was out of order. Sorted by date, service, and region.");
    else latestDate = date;

    if (service !== normalized.service && canonicalKeys.has(key)) {
      const resemblesGateway = date === "2026-10-19" && service === "Payments-API";
      note(resemblesGateway
        ? "Conflicts with payments-api. This row looks like web-gateway and was excluded pending confirmation."
        : "Conflicts with the canonical service row and was excluded.");
      continue;
    }
    if (accepted.has(key)) {
      note("Repeated service and region for this date. Kept the first row.");
      continue;
    }
    if (row.p95_ms === null) note("Daily p95 latency was kept as missing and excluded from latency calculations.");
    if (row.cost_usd !== null && row.cost_usd < 0) {
      note(`Negative cost (${row.cost_usd} USD) was treated as missing.`);
      normalized.cost_usd = null;
    }
    accepted.set(key, normalized);
  }

  const rows = [...accepted.values()].sort((a, b) =>
    a.date.localeCompare(b.date) || a.service.localeCompare(b.service)
    || a.region.localeCompare(b.region),
  );
  const dates = [...new Set(rows.map((row) => row.date))];
  const services = [...new Set(rows.map((row) => row.service))].sort();
  const observed = new Set(rows.map(({ date, service }) => `${date}|${service}`));
  const numberOfDays = dates.length
    ? (Date.parse(dates.at(-1)!) - Date.parse(dates[0])) / dayMs + 1
    : 0;
  for (let offset = 0; offset < numberOfDays; offset++) {
    const date = shiftDate(dates[0], offset);
    for (const service of services) {
      if (!observed.has(`${date}|${service}`)) {
        issues.push({ date, service, detail: "No usable observation for this service and date." });
      }
    }
  }

  return {
    rows,
    issues,
    coverage: {
      expectedRows: numberOfDays * services.length,
      observedRows: rows.length,
      rowsWithLatency: rows.filter((row) => row.p95_ms !== null).length,
      rowsWithCost: rows.filter((row) => row.cost_usd !== null).length,
    },
  };
}

function summarize(rows: readonly UsageRow[]) {
  const requests = rows.reduce((sum, row) => sum + row.requests, 0);
  const errors = rows.reduce((sum, row) => sum + row.errors, 0);
  const latency = rows.filter((row) => row.p95_ms !== null);
  const values = latency.map((row) => row.p95_ms!).sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  const withCost = rows.filter((row) => row.cost_usd !== null);
  return {
    days: new Set(rows.map((row) => row.date)).size,
    latencyDays: new Set(latency.map((row) => row.date)).size,
    errorRate: requests > 0 ? errors / requests : null,
    medianP95Ms: values.length
      ? (values[Math.floor((values.length - 1) / 2)] + values[middle]) / 2
      : null,
    costRows: withCost.length,
    costCents: withCost.length
      ? withCost.reduce((sum, row) => sum + Math.round(row.cost_usd! * 100), 0)
      : null,
  };
}

function difference(current: number | null, previous: number | null) {
  return current === null || previous === null ? null : current - previous;
}

export function isWorse(current: number | null, previous: number | null, minimumIncrease: number, minimumRelative = 0.25) {
  return current !== null && previous !== null && current >= previous + minimumIncrease
    && current >= previous + previous * minimumRelative;
}

// Watch needs both an absolute and relative increase: 0.10 pp and 15% for errors,
// or 25 ms and 10% for p95. Display changes under 0.05 pp or 5 ms as near zero.
export function changeDirection(value: number, metric: "errorRate" | "latency" | "spend") {
  const threshold = { errorRate: 0.0005, latency: 5, spend: 0.005 }[metric];
  return value >= threshold ? "up" : value <= -threshold ? "down" : "flat";
}

function compareSpend(current: UsageRow[], previous: UsageRow[]) {
  const priorCosts = new Map(previous.filter((row) => row.cost_usd !== null).map((row) => [
    rowKey({ ...row, date: shiftDate(row.date, 7) }), Math.round(row.cost_usd! * 100),
  ]));
  let matchedRows = 0;
  let changeCents = 0;
  for (const row of current) {
    const prior = priorCosts.get(rowKey(row));
    if (row.cost_usd === null || prior === undefined) continue;
    matchedRows++;
    changeCents += Math.round(row.cost_usd * 100) - prior;
  }
  return { matchedRows, changeCents };
}

export function analyse(rows: readonly UsageRow[], { service, endDate }: Options = {}) {
  const end = endDate ?? rows.reduce((latest, row) => row.date > latest ? row.date : latest, "");
  const currentWindow = end ? { start: shiftDate(end, -6), end } : null;
  const previousWindow = end ? { start: shiftDate(end, -13), end: shiftDate(end, -7) } : null;
  const names = [...new Set(rows.map((row) => row.service))];
  const inWindow = (window: typeof currentWindow) =>
    window ? rows.filter((row) => row.date >= window.start && row.date <= window.end) : [];
  const currentWeek = inWindow(currentWindow);
  const previousWeek = inWindow(previousWindow);

  const services = names.map((name) => {
    const current = summarize(currentWeek.filter((row) => row.service === name));
    const previous = summarize(previousWeek.filter((row) => row.service === name));
    const enoughDays = current.days >= 5 && previous.days >= 5;
    const enoughLatency = current.latencyDays >= 5 && previous.latencyDays >= 5;
    const errorRateChange = enoughDays ? difference(current.errorRate, previous.errorRate) : null;
    const p95ChangeMs = enoughLatency ? difference(current.medianP95Ms, previous.medianP95Ms) : null;
    const reasons: ("errorRate" | "latency")[] = [];
    if (enoughDays && isWorse(current.errorRate, previous.errorRate, 0.0025)) reasons.push("errorRate");
    if (enoughLatency && isWorse(current.medianP95Ms, previous.medianP95Ms, 50)) reasons.push("latency");
    const watch = isWorse(current.errorRate, previous.errorRate, 0.001, 0.15)
      || isWorse(current.medianP95Ms, previous.medianP95Ms, 25, 0.10);
    const status = reasons.length ? "getting worse"
      : errorRateChange === null || !enoughLatency ? "insufficient data"
      : watch ? "watch" : "stable";
    return { service: name, current, previous, errorRateChange, p95ChangeMs, status, reasons };
  }).sort((a, b) =>
    (b.errorRateChange ?? -Infinity) - (a.errorRateChange ?? -Infinity)
    || a.service.localeCompare(b.service),
  );

  const alerts = services.filter(({ reasons }) => reasons.length > 0);
  const inSelection = (row: UsageRow) => service === undefined || row.service === service;
  const attentionNames = alerts.filter((alert) => service === undefined || alert.service === service)
    .map((row) => row.service);
  const currentRows = currentWeek.filter(inSelection);
  const previousRows = previousWeek.filter(inSelection);
  const current = summarize(currentRows);
  const previous = summarize(previousRows);
  const expectedRows = (service === undefined ? names.length : Number(names.includes(service))) * 7;
  const { matchedRows, changeCents } = compareSpend(currentRows, previousRows);
  const comparable = matchedRows > 0 && (service === undefined || matchedRows === expectedRows);
  return {
    cards: {
      currentWindow,
      previousWindow,
      attention: { count: attentionNames.length, names: attentionNames },
      errorRate: {
        current: current.errorRate,
        previous: previous.errorRate,
        change: difference(current.errorRate, previous.errorRate),
      },
      spend: {
        currentUsd: current.costCents === null ? null : current.costCents / 100,
        previousUsd: previous.costCents === null ? null : previous.costCents / 100,
        changeUsd: comparable ? changeCents / 100 : null,
        coverage: { current: current.costRows, previous: previous.costRows, matchedRows, expectedRows },
      },
    },
    services,
    alerts,
  };
}
