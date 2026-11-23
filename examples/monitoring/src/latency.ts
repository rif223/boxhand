// Simulated latency check with occasional timeouts (error in the logs).
import { log } from "@tsbox/log";

setInterval(() => {
  const ms = Math.round(20 + Math.random() * 180);
  if (Math.random() < 0.1) log.error("check timed out", { target: "api.example", after: 1000 });
  else log.info("latency", { target: "api.example", ms });
}, 4000);
