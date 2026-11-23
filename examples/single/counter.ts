// Single script without a project: counts its runs in kv and ends. Every start (or restart) adds one.
//   Boxhand: "Run script" -> examples/single/counter.ts, SDKs kv + log
//   CLI:     tsbox run -d examples/single/counter.ts --sdk kv --sdk log --mem 160Mi
import { kv } from "@tsbox/kv";
import { log } from "@tsbox/log";

const n = ((await kv.get<number>("runs")) ?? 0) + 1;
await kv.set("runs", n);
log.info("run counted", { run: n });
