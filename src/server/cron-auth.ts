import { createHmac, timingSafeEqual } from "node:crypto";

export function verifiedCronMinute(headers: Headers, secret: string, now = Date.now()) {
  const time = headers.get("x-livesave-cron-time");
  const supplied = headers.get("x-livesave-cron-signature");
  if (!time || !/^\d{10}$/.test(time) || !supplied || !/^[a-f0-9]{64}$/.test(supplied)) return null;
  const epoch = Number(time);
  const age = Math.floor(now / 1000) - epoch;
  if (age < -5 || age > 70) return null;
  const expected = createHmac("sha256", secret).update(`livesave-analysis-cron-v1:${time}`).digest();
  return timingSafeEqual(Buffer.from(supplied, "hex"), expected) ? Math.floor(epoch / 60) : null;
}
