"use client";

import { useState } from "react";
import type { UsageSnapshot } from "../lib/dataset";
import { isWorse } from "../lib/usage";

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const rate = (n: number) => `${(n * 100).toFixed(2)}%`;
const ms = (n: number) => `${number.format(n)} ms`;
const signed = (n: number, format: (n: number) => string) => `${n > 0 ? "+" : ""}${format(n)}`;
const points = (n: number) => signed(n, (v) => `${(v * 100).toFixed(2)} pp`);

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

  async function selectService(id: string) {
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
      <header><h1>Service usage</h1><p>{cards.currentWindow?.start} to {cards.currentWindow?.end} vs. {cards.previousWindow?.start} to {cards.previousWindow?.end}</p></header>
      <section className={alerts.length ? "banner warning" : "banner"} aria-label="Service alerts" aria-live="polite">
        {alerts.length === 0 ? <p>No deterioration alerts for this selection.</p> : alerts.map((alert) => (
          <p key={alert.service}>
            <strong>{alert.service} is getting worse.</strong>{" "}
            {alert.reasons.includes("errorRate") && <>Error rate <Value value={alert.previous.errorRate} format={rate} /> → <Value value={alert.current.errorRate} format={rate} />. </>}
            {alert.reasons.includes("latency") && <>Median daily p95 <Value value={alert.previous.medianP95Ms} format={ms} /> → <Value value={alert.current.medianP95Ms} format={ms} />. </>}
            Last 7 days vs. previous 7.
          </p>
        ))}
      </section>

      <section className="cards" aria-label="Weekly metrics">
        <article><h2>Services needing attention</h2><strong>{cards.attention.count}</strong><p>{cards.attention.names.join(", ") || "None flagged"}</p></article>
        <article><h2>Error rate · last 7 days</h2><strong><Value value={cards.errorRate.current} format={rate} /></strong><p><Value value={cards.errorRate.change} format={points} missing="Prior-week comparison unavailable" /> vs. previous 7 days</p></article>
        <article><h2>Spend · last 7 days</h2><strong><Value value={spend.currentUsd} format={currency.format} /></strong>
          <p>{spend.changeUsd === null ? "Not comparable" : `${signed(spend.changeUsd, currency.format)} on matched days`}</p>
          <small>{spend.coverage.current}/{spend.coverage.expectedRows} service-days this week · {spend.coverage.previous}/{spend.coverage.expectedRows} prior · {spend.coverage.matchedRows} matched</small>
        </article>
      </section>

      <section aria-labelledby="service-heading">
        <h2 id="service-heading">Service health</h2>
        <div className="table"><table aria-labelledby="service-heading">
          <thead><tr><th>Service</th><th>Error rate</th><th>Change</th><th>Median daily p95</th><th>Change</th><th>Spend</th><th>Status</th></tr></thead>
          <tbody>{services.map((row) => (
            <tr key={row.service}>
              <th scope="row">{row.service}</th>
              <td><Value value={row.current.errorRate} format={rate} /></td>
              <td><Value value={row.errorRateChange} format={points} missing="Insufficient data for comparison" /></td>
              <td><Value value={row.current.medianP95Ms} format={ms} /></td>
              <td><Value value={row.p95ChangeMs} format={(n) => signed(n, ms)} missing="Insufficient data for comparison" /></td>
              <td><Value value={row.current.costCents === null ? null : row.current.costCents / 100} format={currency.format} /></td>
              <td><span className={row.reasons.length ? "badge warning" : "badge"}>{row.status}</span></td>
            </tr>
          ))}</tbody>
        </table></div>
      </section>

      <section aria-label="Service filter and daily usage" aria-busy={pending}>
        <label>Service filter <select value={service} disabled={pending} onChange={(event) => void selectService(event.target.value)}>
          <option value="">All services</option>
          {serviceIds.map((id) => <option key={id}>{id}</option>)}
        </select></label>
        {pending && <small role="status"> Loading…</small>}
        {error && <p role="alert">{error}</p>}
        {service && <>
          <h2 id="daily-heading">Daily usage · {service}</h2>
          {alerts.length > 0 && <p>↑ Latest-week values above the prior-week alert threshold</p>}
          <div className="table daily"><table aria-labelledby="daily-heading">
            <thead><tr><th>Date</th><th>Requests</th><th>Error rate</th><th>p95</th><th>Cost</th></tr></thead>
            <tbody>{[...daily].reverse().map((row) => {
              const alert = alerts[0];
              const recent = cards.currentWindow !== null && row.date >= cards.currentWindow.start && row.date <= cards.currentWindow.end;
              const errorRate = row.requests ? row.errors / row.requests : null;
              return (
                <tr key={`${row.date}|${row.region}`}>
                  <th scope="row">{row.date}</th><td>{number.format(row.requests)}</td>
                  <td><Value value={errorRate} format={rate} flagged={recent && alert?.reasons.includes("errorRate") && isWorse(errorRate, alert.previous.errorRate, 0.0025)} /></td>
                  <td><Value value={row.p95_ms} format={ms} flagged={recent && alert?.reasons.includes("latency") && isWorse(row.p95_ms, alert.previous.medianP95Ms, 50)} /></td>
                  <td><Value value={row.cost_usd} format={currency.format} /></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </>}
      </section>

      <details>
        <summary>Data notes · {issues.length} issues</summary>
        <p>{coverage.observedRows}/{coverage.expectedRows} service-days recorded across all services.</p>
        <ul>{issues.map(({ date, service, detail }) => <li key={`${date}|${service}|${detail}`}><strong>{date} · {service}</strong> — {detail}</li>)}</ul>
      </details>
    </main>
  );
}
