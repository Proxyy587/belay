// A small unified diff (no dependency), so the user sees exactly what Belay would change before it changes anything.

/** Unified diff of two texts with 3 lines of context. Empty string when equal. */
export function unifiedDiff(before: string | null, after: string | null, path: string): string {
  const a = before === null ? [] : before.replace(/\n$/, "").split("\n");
  const b = after === null ? [] : after.replace(/\n$/, "").split("\n");
  if (before === after) return "";
  const ops = diffLines(a, b);
  const header = `--- ${before === null ? "/dev/null" : path}\n+++ ${after === null ? "/dev/null" : path}\n`;
  const CTX = 3;
  const out: string[] = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i]!.t === " ") { i++; continue; }
    const start = Math.max(0, i - CTX);
    let end = i, lastChange = i;
    while (end < ops.length && end - lastChange <= CTX * 2) { if (ops[end]!.t !== " ") lastChange = end; end++; }
    end = Math.min(ops.length, lastChange + CTX + 1);
    const slice = ops.slice(start, end);
    const aStart = ops.slice(0, start).filter((o) => o.t !== "+").length + 1;
    const bStart = ops.slice(0, start).filter((o) => o.t !== "-").length + 1;
    const aLen = slice.filter((o) => o.t !== "+").length, bLen = slice.filter((o) => o.t !== "-").length;
    out.push(`@@ -${aLen ? aStart : aStart - 1},${aLen} +${bLen ? bStart : bStart - 1},${bLen} @@`);
    for (const o of slice) out.push(o.t + o.s);
    i = end;
  }
  return header + out.join("\n") + "\n";
}

type Op = { t: " " | "+" | "-"; s: string };

/** Longest-common-subsequence line diff. Settings files are small; a huge file falls back to "all replaced". */
function diffLines(a: string[], b: string[]): Op[] {
  let lo = 0;
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++;
  let ha = a.length, hb = b.length;
  while (ha > lo && hb > lo && a[ha - 1] === b[hb - 1]) { ha--; hb--; }
  const ma = a.slice(lo, ha), mb = b.slice(lo, hb);
  const head: Op[] = a.slice(0, lo).map((s) => ({ t: " ", s }));
  const tail: Op[] = a.slice(ha).map((s) => ({ t: " ", s }));
  if (ma.length * mb.length > 4_000_000) return [...head, ...ma.map((s) => ({ t: "-" as const, s })), ...mb.map((s) => ({ t: "+" as const, s })), ...tail];
  const n = ma.length, m = mb.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = ma[i] === mb[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const mid: Op[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (ma[i] === mb[j]) { mid.push({ t: " ", s: ma[i]! }); i++; j++; }
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) mid.push({ t: "-", s: ma[i++]! });
    else mid.push({ t: "+", s: mb[j++]! });
  }
  while (i < n) mid.push({ t: "-", s: ma[i++]! });
  while (j < m) mid.push({ t: "+", s: mb[j++]! });
  return [...head, ...mid, ...tail];
}
