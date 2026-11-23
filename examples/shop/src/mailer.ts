// Pretends to send confirmation mails; now and then a mail "bounces" (warning in the logs).
import { log } from "@tsbox/log";

let sent = 0;
log.info("mailer ready");

setInterval(() => {
  sent++;
  if (Math.random() < 0.15) {
    log.warn("mail bounced, retrying later", { mail: sent });
  } else {
    log.info("mail sent", { mail: sent });
  }
}, 6000);
