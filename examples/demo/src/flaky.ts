// Runs for a few seconds and then crashes, so Boxhand shows restarts and events.
import { log } from "@tsbox/log";

log.info("flaky started");
const buf: number[][] = [];
const t = setInterval(() => buf.push(new Array(50_000).fill(Math.random())), 200);
setTimeout(() => {
  clearInterval(t);
  log.error("simulated crash");
  Deno.exit(1);
}, 8000);
