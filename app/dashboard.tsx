"use client";

import { useState } from "react";
import type { UsageSnapshot } from "../lib/dataset";
import { changeDirection, dailyHistory, isWorse, type UsageRow } from "../lib/usage";

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const rate = (n: number) => `${(n * 100).toFixed(2)}%`;
const ms = (n: number) => `${number.format(n)} ms`;
const points = (n: number) => `${(n * 100).toFixed(2)} pp`;

function Change({ value, format, metric }: {
  value: number | null;
  format: (n: number) => string;
  metric: Parameters<typeof changeDirection>[1];
}) {
  if (value === null) return <Value value={null} format={format} missing="Prior-week comparison unavailable" />;
  const direction = changeDirection(value, metric);
  return <span className={`change ${direction}`}>
    <span aria-hidden="true">{direction === "up" ? "▲" : direction === "down" ? "▼" : "≈"}</span>{" "}
    <span className="sr-only">{direction === "up" ? "Increase of " : direction === "down" ? "Decrease of " : "About "}</span>
    {format(direction === "flat" ? 0 : Math.abs(value))}
  </span>;
}

function Sparkline({ rows, start, service }: { rows: UsageRow[]; start: string | undefined; service: string }) {
  if (!start) return <abbr title="No daily error rates available">-</abbr>;
  const days = Array.from({ length: 14 }, () => ({ errors: 0, requests: 0 }));
  for (const row of rows) {
    if (row.service !== service) continue;
    const day = days[(Date.parse(row.date) - Date.parse(start)) / 86_400_000];
    if (!day) continue;
    day.errors += row.errors;
    day.requests += row.requests;
  }
  const rates = days.map(({ errors, requests }) => requests ? errors / requests : null);
  const recorded = rates.filter((value) => value !== null);
  if (recorded.length === 0) return <abbr title="No daily error rates available">-</abbr>;
  const min = Math.min(...recorded);
  const max = Math.max(...recorded);
  const points = rates.map((value, day) =>
    value === null ? null : [3 + day * 6, max === min ? 11 : 18 - 14 * (value - min) / (max - min)]);
  const path = points.map((point, index) =>
    point ? `${points[index - 1] ? "L" : "M"} ${point.join(" ")}` : "").join(" ");
  const label = `${service}: daily error rate, first ${rate(recorded[0])}, last ${rate(recorded[recorded.length - 1])}. ${recorded.length} of 14 days recorded.`;
  return <svg className="sparkline" width="84" height="22" viewBox="0 0 84 22" role="img" aria-label={label}>
    <title>{label}</title>
    <path d={path} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    {points.map((point, index) => point && !points[index - 1] && !points[index + 1] &&
      <circle key={index} cx={point[0]} cy={point[1]} r="1.6" fill="currentColor" />)}
  </svg>;
}

function Value({ value, format, missing = "No measurement available", flagged = false }: {
  value: number | null;
  format: (n: number) => string;
  missing?: string;
  flagged?: boolean;
}) {
  if (value === null) return <abbr title={missing} aria-label={missing}>-</abbr>;
  if (flagged) return <mark title="Above the prior-week baseline by the alert threshold">{format(value)} ↑</mark>;
  return format(value);
}

export default function Dashboard({ initial, serviceIds }: { initial: UsageSnapshot; serviceIds: string[] }) {
  const [data, setData] = useState(initial);
  const [service, setService] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { cards, alerts, services, daily, issues, coverage } = data;
  const { spend } = cards;
  const selection = service || "All services";
  const selectedAlert = alerts.find((alert) => alert.service === service);
  const firstDay = initial.daily[0]?.date;
  const lastDay = initial.daily.at(-1)?.date;

  async function selectService(id: string) {
    if (pending || id === service) return;
    setPending(true);
    setError("");
    try {
      const query = id ? `?${new URLSearchParams({ service: id })}` : "";
      const response = await fetch(`/api/usage${query}`);
      if (!response.ok) throw new Error("Could not load service usage. Try again.");
      setData(await response.json());
      setService(id);
    } catch {
      setError("Could not load service usage. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main>
      <header>
        <h1>Service usage</h1>
        <div className="filter">
          <label>Service filter <select value={service} disabled={pending} onChange={(event) => void selectService(event.target.value)}>
            <option value="">All services</option>
            {serviceIds.map((id) => <option key={id}>{id}</option>)}
          </select></label>
          {pending && <small role="status"> Loading…</small>}
          {error && <p role="alert">{error}</p>}
        </div>
        <p>{cards.currentWindow?.start} to {cards.currentWindow?.end} vs. {cards.previousWindow?.start} to {cards.previousWindow?.end}</p>
      </header>
      <section className={`banner ${alerts.length ? "bad" : "good"}`} aria-label="Service alerts" aria-live="polite">
        {alerts.length === 0 ? <p>No deterioration alerts across services.</p> : alerts.map((alert) => (
          <p key={alert.service}>
            <strong>{alert.service} is getting worse.</strong>{" "}
            {alert.reasons.includes("errorRate") && <>Error rate <Value value={alert.previous.errorRate} format={rate} /> → <Value value={alert.current.errorRate} format={rate} />. </>}
            {alert.reasons.includes("latency") && <>Median daily p95 <Value value={alert.previous.medianP95Ms} format={ms} /> → <Value value={alert.current.medianP95Ms} format={ms} />. </>}
            Last 7 days vs. previous 7.{" "}
            {service !== alert.service && <button type="button" disabled={pending} onClick={() => void selectService(alert.service)}>View {alert.service}</button>}
          </p>
        ))}
      </section>

      <section aria-labelledby="weekly-heading" aria-busy={pending}>
        <h2 id="weekly-heading">Weekly metrics · {selection}</h2>
        <div className="cards">
          <article><h3>Services needing attention</h3><strong>{cards.attention.count}</strong><p>{cards.attention.names.join(", ") || "None flagged"}</p></article>
          <article><h3>Error rate · last 7 days</h3><strong><Value value={cards.errorRate.current} format={rate} /></strong><p><Change value={cards.errorRate.change} format={points} metric="errorRate" /> vs. previous 7 days</p></article>
          <article><h3>Spend · last 7 days</h3><strong><Value value={spend.currentUsd} format={currency.format} /></strong>
            <p>{spend.changeUsd === null ? <span className="badge neutral">Not comparable</span>
              : <><Change value={spend.changeUsd} format={currency.format} metric="spend" /> on matched days</>}</p>
            <small>Service-days · {spend.coverage.current}/{spend.coverage.expectedRows} this week · {spend.coverage.previous}/{spend.coverage.expectedRows} prior · {spend.coverage.matchedRows} matched</small>
          </article>
        </div>
      </section>

      <section aria-labelledby="service-heading">
        <h2 id="service-heading">Service health</h2>
        <div className="table"><table aria-labelledby="service-heading">
          <thead><tr><th>Service</th><th>Error rate</th><th title="Error-rate change">Change</th><th title="Daily error rate, scaled per service">14-day trend</th><th>Median daily p95</th><th title="Latency change">Change</th><th>Spend</th><th>Status</th></tr></thead>
          <tbody>{services.map((row) => {
            const [status, tone] = row.status === "getting worse" ? ["Getting worse", "bad"]
              : row.status === "insufficient data" ? ["Not comparable", "neutral"]
              : row.status === "watch" ? ["Watch", "watch"] : ["Stable", "good"];
            return (
            <tr key={row.service} className={service === row.service ? "selected" : undefined} onClick={() => void selectService(row.service)}>
              <th scope="row"><button type="button" className="service-button" aria-pressed={service === row.service} disabled={pending} onClick={(event) => {
                event.stopPropagation();
                void selectService(row.service);
              }}>{row.service}</button></th>
              <td><Value value={row.current.errorRate} format={rate} /></td>
              <td><Change value={row.errorRateChange} format={points} metric="errorRate" /></td>
              <td><Sparkline rows={initial.daily} start={cards.previousWindow?.start} service={row.service} /></td>
              <td><Value value={row.current.medianP95Ms} format={ms} /></td>
              <td><Change value={row.p95ChangeMs} format={ms} metric="latency" /></td>
              <td><Value value={row.current.costCents === null ? null : row.current.costCents / 100} format={currency.format} /></td>
              <td><span className={`badge ${tone}`} title={tone === "watch" ? "Error rate or p95 increased below the alert threshold" : undefined}>{status}</span></td>
            </tr>
          );})}</tbody>
        </table></div>
      </section>

      {service && <section aria-labelledby="daily-heading" aria-busy={pending}>
          <h2 id="daily-heading">Daily usage · {selection}</h2>
          {selectedAlert && <p>↑ Latest-week values above the prior-week alert threshold</p>}
          <div className="table daily"><table aria-labelledby="daily-heading">
            <thead><tr><th>Date</th><th>Requests</th><th>Error rate</th><th>p95</th><th>Cost</th></tr></thead>
            <tbody>{firstDay && lastDay && dailyHistory(daily, firstDay, lastDay).map(({ date, rows }) => rows.length === 0 ? (
              <tr key={date} className="missing-day"><th scope="row">{date}</th><td colSpan={4}>No data recorded</td></tr>
            ) : rows.map((row) => {
              const recent = cards.currentWindow !== null && row.date >= cards.currentWindow.start && row.date <= cards.currentWindow.end;
              const errorRate = row.requests ? row.errors / row.requests : null;
              return (
                <tr key={`${row.date}|${row.region}`}>
                  <th scope="row">{row.date}</th><td>{number.format(row.requests)}</td>
                  <td><Value value={errorRate} format={rate} flagged={recent && selectedAlert?.reasons.includes("errorRate") && isWorse(errorRate, selectedAlert.previous.errorRate, 0.0025)} /></td>
                  <td><Value value={row.p95_ms} format={ms} flagged={recent && selectedAlert?.reasons.includes("latency") && isWorse(row.p95_ms, selectedAlert.previous.medianP95Ms, 50)} /></td>
                  <td><Value value={row.cost_usd} format={currency.format} /></td>
                </tr>
              );
            }))}</tbody>
          </table></div>
      </section>}

      <details>
        <summary>Data notes · {issues.length} issues</summary>
        <p>{coverage.observedRows}/{coverage.expectedRows} service-days recorded across all services.</p>
        <ul>{issues.map(({ date, service, detail }) => <li key={`${date}|${service}|${detail}`}><strong>{date} · {service}</strong> — {detail}</li>)}</ul>
      </details>
    </main>
  );
}
