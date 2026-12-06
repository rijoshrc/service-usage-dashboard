# Service usage dashboard

A morning dashboard for operations leads to spot worsening services, check spend, and inspect daily usage across eight services.

## Run locally

Node 20.9+.

```sh
npm install && npm run dev
```

Open [localhost:3000](http://localhost:3000). Run tests with `npm test`.

## What the page shows

The dashboard compares the last seven days in the data with the previous seven. Weekend traffic roughly halves, so the comparison uses errors divided by requests. Each service is compared with its own baseline because typical latency varies by service. For example, daily p95 for `reports` is often around one second.

The page shows alerts, error rate and spend, a service table ranked by error-rate change, and 14-day error-rate trends. Select a service to inspect its daily measurements.

## Status rules

- **Getting worse** when error rate rises by at least 0.25 percentage points and 25% relative, or median daily p95 rises by at least 50 ms and 25% relative.
- **Watch** when both metrics can be compared, Getting worse hasn’t triggered, and either error rate rises by at least 0.10 percentage points and 15% relative or median daily p95 rises by at least 25 ms and 10% relative.
- **Stable** when both metrics can be compared and neither status threshold is met.
- **Not comparable** when either week has fewer than five usable days for either metric, or an error rate cannot be calculated. A metric with enough data can still trigger Getting worse.

Changes smaller than 0.05 percentage points or 5 ms in either direction display as approximately zero.

## Data issues

- Oct 5, `media-resize` had missing p95. Kept the row and omitted the value from latency calculations.
- Oct 9, `search` had a cost of −$130.28. Treated cost as missing and kept the other measurements.
- Oct 12, `payments-api` had an exact duplicate. Kept the first copy.
- Oct 15, `auth-api` had missing p95. Kept the row and omitted the value from latency calculations.
- Oct 19, `Payments-API` conflicted with `payments-api`. Kept the canonical row and excluded the conflicting one.
- Oct 19, `web-gateway` had no confirmed record. Its daily table shows “No data recorded.”
- Oct 25, the `ledger` row appeared among Oct 26 rows. Sorted by date, service, and region.

## Decisions and assumptions

- Spend change pairs each service-day with the same service seven days earlier and uses pairs with usable cost in both weeks. The card shows coverage and reports “Not comparable” when the selected service has a gap.
- The Oct 19 `Payments-API` row resembles `web-gateway`. It stays excluded pending source confirmation.
- Missing service-days stay visible as gaps without estimated values.

## What I’d change with more time

Add an import-time report that flags duplicates, missing service-days, and invalid measurements before the dashboard refreshes.

## How I used Codex

## How I used Codex

I started by explaining my understanding of the brief to Codex and asked it to point out missing requirements and edge cases before planning. I asked Codex to audit the data and propose a plan before writing code. Its audit was solid (including spotting that the Oct 19 "Payments-API" row is really web-gateway data), but I pushed back on:

- Headline cards using full-month totals, which hid the search incident; switched to last 7 days vs previous 7.
- Over-engineered weekday pairing and source-line tracking; removed.
- A +$198 spend increase that was mostly a missing day; changed to a matched-day comparison.
- The service filter hiding the global alert; alerts now always cover all services.
- "Watch" flagging noise (+0.01 pp); added minimum absolute and relative thresholds.
  I built in small steps (cleaning + tests, analysis, API, page) and checked each against my own calculations.
