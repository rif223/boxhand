// One-off job: runs a few steps and ends with code 0. With restart "no" the box stays
// "exited" afterwards - this is how a finished job looks in Boxhand.
import { log } from "@tsbox/log";

const steps = ["create tables", "copy data", "build indexes"];
for (const [i, step] of steps.entries()) {
  log.info("migration step", { step: i + 1, of: steps.length, what: step });
  await new Promise((r) => setTimeout(r, 1500));
}
log.info("migration finished");
