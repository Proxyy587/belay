import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { installCrashGuard } from "./crashguard";

test("a stray rejection or exception is logged in one line, not fatal", () => {
  const p = new EventEmitter(); const lines: string[] = [];
  installCrashGuard(p as any, (l) => lines.push(l));
  p.emit("unhandledRejection", new Error("boom\nsecret stack line"));
  p.emit("uncaughtException", "plain string");
  expect(lines).toEqual(["belayd survived an unhandled rejection: boom", "belayd survived an uncaught exception: plain string"]);
});
