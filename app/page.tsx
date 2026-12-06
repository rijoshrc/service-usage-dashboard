import { serviceIds, usageSnapshot } from "../lib/dataset";
import Dashboard from "./dashboard";

export default function Page() {
  return <Dashboard initial={usageSnapshot()} serviceIds={serviceIds} />;
}
