import { expect, test } from "bun:test";
import { savedReportTitle } from "./claude";

test("a saved report becomes a file title the chat can show as a card", () => {
  expect(savedReportTitle("Saved 2026-12-09-crm-shortlist-2.csv (412 bytes) in the Reports folder. The user can open it.")).toBe("Saved report 2026-12-09-crm-shortlist-2.csv");
  expect(savedReportTitle("Error: the report is empty")).toBeNull();
  expect(savedReportTitle("")).toBeNull();
});
