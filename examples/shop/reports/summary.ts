// Writes a small report every 15 seconds and keeps the number of reports in kv.
import { kv } from "@tsbox/kv";
import { log } from "@tsbox/log";

let reports = (await kv.get<number>("reports")) ?? 0;

setInterval(async () => {
  reports++;
  await kv.set("reports", reports);
  log.info("report written", { report: reports, keys: (await kv.list()).length });
}, 15000);
