// Single script without a project that crashes after a few seconds.
// Start it with restart "on-failure:3": tsbox restarts it three times, then the box is "failed".
//   Boxhand: "Run script" -> examples/single/crashy.ts, SDK log, restart on-failure:3
//   CLI:     tsbox run -d examples/single/crashy.ts --sdk log --restart on-failure:3 --mem 160Mi
import { log } from "@tsbox/log";

log.info("crashy started");
setTimeout(() => {
  log.error("something went wrong");
  throw new Error("something went wrong"); // ends the script, with every runtime
}, 5000);
