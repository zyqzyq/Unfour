// Summarize repeated runs of measure-desktop.mjs with the same binary and fixtures.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const files = process.argv.slice(2);
assert.ok(files.length, "Pass one or more desktop benchmark JSON files");
const runs = await Promise.all(files.map(async file => JSON.parse(await readFile(file, "utf8"))));
const groups = ["unfour", "webview2", "dwm"];
const output = { runs: files.length, idleAndPeak: {}, interactions: {} };
const round = value => Math.round(value * 100) / 100;
for (const { name } of runs[0].scenarios) {
  const elapsed = Object.fromEntries(groups.map(g => [g, 0]));
  const cpu = { ...elapsed }, memory = { ...elapsed }, measurements = { ...elapsed };
  const appPeaks = [], counts = [];
  for (const run of runs) {
    const interval = run.scenarios.find(s => s.name === name);
    const snapshots = run.samples.filter(s => s.timeMs >= interval.startMs && s.timeMs <= interval.endMs);
    counts.push(snapshots.length);
    for (let i = 0; i < snapshots.length; i++) {
      const sample = snapshots[i], rates = {};
      for (const group of groups) {
        const rows = sample.rows.filter(row => row.group === group);
        if (!rows.length) continue;
        memory[group] += rows.reduce((sum, row) => sum + row.workingSetBytes, 0) / 2 ** 20;
        measurements[group]++;
        if (!i) continue;
        const previous = snapshots[i - 1].rows.filter(row => row.group === group);
        if (previous.length !== rows.length) continue;
        const delta = rows.map(row => {
          const last = previous.find(p => p.id === row.id);
          return last ? row.cpu100ns - last.cpu100ns : NaN;
        });
        const ticks = rows[0].clock100ns - previous[0].clock100ns;
        if (ticks <= 0 || delta.some(v => !Number.isFinite(v) || v < 0)) continue;
        const used = delta.reduce((a, b) => a + b, 0) / sample.logicalProcessors;
        elapsed[group] += ticks;
        cpu[group] += used;
        rates[group] = 100 * used / ticks;
      }
      if (rates.unfour !== undefined && rates.webview2 !== undefined) appPeaks.push(rates.unfour + rates.webview2);
    }
  }
  output.idleAndPeak[name] = { samplesPerRun: counts,
    ...Object.fromEntries(groups.map(g => [g, {
      cpuPct: elapsed[g] ? round(100 * cpu[g] / elapsed[g]) : null,
      workingSetMiB: measurements[g] ? round(memory[g] / measurements[g]) : null,
    }])),
    appPlusWebviewPeakPct: appPeaks.length ? round(Math.max(...appPeaks)) : null,
  };
}
function latency(times) {
  times.sort((a, b) => a - b);
  return { n: times.length, p50ms: round(times[Math.ceil(times.length / 2) - 1]),
    p95ms: round(times[Math.ceil(times.length * 0.95) - 1]), maxMs: round(times.at(-1)), over50ms: times.filter(t => t > 50).length };
}
for (const action of ["navigate", "theme"]) {
  const perRun = runs.map(r => (r.interactions ?? []).filter(i => i.action === action).map(i => i.ms)).filter(times => times.length);
  if (perRun.length === 0) continue;
  output.interactions[action] = latency(perRun.flat());
  if (action === "theme") {
    output.interactions.firstThemeMs = perRun.map(times => round(times[0]));
    const warm = perRun.flatMap(times => times.slice(1));
    if (warm.length) output.interactions.warmTheme = latency(warm);
  }
}
console.log(JSON.stringify(output, null, 2));
