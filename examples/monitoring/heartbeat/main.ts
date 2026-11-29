// Heartbeat every 3 seconds; the last beat is kept in kv.
import { kv } from "@tsbox/kv";
import { log } from "@tsbox/log";

let beats = (await kv.get<number>("beats")) ?? 0;
setInterval(async () => {
  beats++;
  await kv.set("beats", beats);
  await kv.set("last", new Date().toISOString());
  log.debug("beat", { n: beats });
}, 3000);
