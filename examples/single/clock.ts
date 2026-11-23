// Single script without a project: logs the time every 5 seconds and keeps running.
//   Boxhand: "Run script" -> examples/single/clock.ts, SDK log
//   CLI:     tsbox run -d examples/single/clock.ts --sdk log --mem 160Mi
import { log } from "@tsbox/log";

setInterval(() => log.info("clock", { now: new Date().toLocaleTimeString("de-DE") }), 5000);
