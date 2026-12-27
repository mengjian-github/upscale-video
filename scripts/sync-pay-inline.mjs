#!/usr/bin/env node
// Syncs backend/payments.mjs verbatim into worker.mjs and backend/api.mjs
// between the BEGIN/END inline markers (worker.mjs cannot resolve static
// imports; the backend smoke runs it as a string script).
import { readFileSync, writeFileSync } from "node:fs";

const src = readFileSync("backend/payments.mjs", "utf8");
const begin = "// ---- BEGIN inline backend/payments.mjs (keep identical) ----";
const end = "// ---- END inline backend/payments.mjs ----";
const startIdx = src.indexOf(begin);
const endIdx = src.indexOf(end);
if (startIdx < 0 || endIdx < 0) throw new Error("markers missing in backend/payments.mjs");
const block = src.slice(startIdx, endIdx + end.length) + "\n";

for (const target of ["worker.mjs", "backend/api.mjs"]) {
  const text = readFileSync(target, "utf8");
  const b = text.indexOf(begin);
  const e = text.indexOf(end);
  let next;
  if (b >= 0 && e >= 0) {
    next = text.slice(0, b) + block + text.slice(e + end.length + 1);
  } else {
    const anchor = "async function handleApi(request, env) {";
    if (!text.includes(anchor)) throw new Error("anchor missing in " + target);
    next = text.replace(anchor, block + "\n" + anchor);
  }
  writeFileSync(target, next);
  console.log("synced", target);
}
