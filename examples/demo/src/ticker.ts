// Logs a heartbeat every 2 seconds and counts ticks persistently in kv.
import { kv } from "@tsbox/kv";
import { log } from "@tsbox/log";

let n = (await kv.get<number>("ticks")) ?? 0;
setInterval(async () => {
  n++;
  await kv.set("ticks", n);
  log.info("tick", { n });
}, 2000);
