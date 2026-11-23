// Short job: cleans up, logs and ends. With restart "always" tsbox starts it again,
// so the restart counter of this script keeps growing (on purpose).
import { log } from "@tsbox/log";

log.info("cleanup run");
await new Promise((r) => setTimeout(r, 20000));
log.info("cleanup done");
