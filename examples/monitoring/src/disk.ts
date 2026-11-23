// Simulated disk check: the fill level wanders around, above 85 % it warns.
import { log } from "@tsbox/log";

let used = 60;
setInterval(() => {
  used = Math.min(99, Math.max(40, used + (Math.random() - 0.45) * 6));
  const pct = Math.round(used);
  if (pct > 85) log.warn("disk almost full", { used: pct });
  else log.info("disk ok", { used: pct });
}, 5000);
