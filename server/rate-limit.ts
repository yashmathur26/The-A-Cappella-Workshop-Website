import type { Request } from "express";
import rateLimit from "express-rate-limit";

/**
 * The visitor's own address. Railway passes it as X-Real-IP; without that every
 * visitor would look like Railway's proxy and share one limit. A home's IPv6
 * addresses all start with the same four groups, so those count as one visitor.
 */
export function visitorIp(req: Request): string {
  const ip = (req.get("x-real-ip") || req.socket.remoteAddress || "unknown").replace(/^::ffff:/, "");
  return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
}

export const limitPerVisitor = (limit: number, minutes = 15, message = "Too many tries. Please wait a few minutes.") =>
  rateLimit({
    windowMs: minutes * 60_000, limit, standardHeaders: false, legacyHeaders: false,
    keyGenerator: visitorIp, message: { message },
  });

/**
 * One allowance for everything that emails a code. They all share the daily
 * email limit, so one visitor mustn't be able to use it up for everyone.
 */
export const limitEmailsPerVisitor = limitPerVisitor(20, 60, "Too many codes requested. Please wait an hour, or write to theacappellaworkshop@gmail.com.");
