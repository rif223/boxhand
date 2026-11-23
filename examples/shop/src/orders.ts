// Creates a fake order every few seconds and counts them persistently in kv.
import { kv } from "@tsbox/kv";
import { log } from "@tsbox/log";

const products = ["Kaffee", "Tee", "Kakao", "Mate", "Limo"];
let total = (await kv.get<number>("orders")) ?? 0;
log.info("order generator started", { known: total });

setInterval(async () => {
  total++;
  const product = products[Math.floor(Math.random() * products.length)];
  const amount = Math.round((2 + Math.random() * 18) * 100) / 100;
  await kv.set("orders", total);
  log.info("order created", { id: total, product, amount });
}, 4000);
