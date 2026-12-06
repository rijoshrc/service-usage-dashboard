import { serviceIds, usageSnapshot } from "../../../lib/dataset";

export function GET(request: Request) {
  const service = new URL(request.url).searchParams.get("service");
  if (service !== null && !serviceIds.includes(service)) {
    return Response.json({ error: `Unknown service "${service}". Valid services: ${serviceIds.join(", ")}.` }, { status: 400 });
  }
  return Response.json(usageSnapshot(service ?? undefined));
}
