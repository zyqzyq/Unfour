// Read the matching per-run JSON files produced by measure-desktop.mjs.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

const files = process.argv.slice(2);
if (!files.length) throw new Error("Usage: node scripts/bastion/analyze-navigation.mjs <run.json> [...]");

const round = value => Number(value.toFixed(3));
const groups = ["unfour", "webview2", "dwm"];
const total = values => values.reduce((sum, value) => sum + value, 0);
const fileTimeEpochMs = 11_644_473_600_000;

// The CIM query returns after the counter snapshot. Use the Windows counter
// clock for both fractional boundary intervals and matching WebView events.
function counterWallMs(sample) {
  const native = sample.rows.find(row => row.group === "unfour");
  if (!native) return null;
  return native.clock100ns / 10_000 - fileTimeEpochMs;
}

function processDelta(previous, current, group, roles) {
  const before = new Map(previous.rows.filter(r => r.group === group).map(r => [r.id, r]));
  const rows = current.rows.filter(r => r.group === group);
  if (!rows.length || rows.length !== before.size) return null;
  const processes = [];
  for (const row of rows) {
    const old = before.get(row.id);
    if (!old || row.cpu100ns < old.cpu100ns || row.clock100ns <= old.clock100ns) return null;
    const cpuMs = (row.cpu100ns - old.cpu100ns) / 10_000;
    if (!Number.isFinite(cpuMs)) throw new Error("Invalid CPU counter");
    processes.push({ pid: row.id, group, role: row.role ?? roles[row.id] ?? null, cpuMs });
  }
  const clockMs = (rows[0].clock100ns - before.get(rows[0].id).clock100ns) / 10_000;
  const cpuMs = total(processes.map(p => p.cpuMs));
  return { cpuMs, clockMs, processes, pct: 100 * cpuMs / clockMs / current.logicalProcessors };
}

const quantile = (sorted, p) => round(sorted[Math.ceil(sorted.length * p) - 1]);

function latency(actions) {
  const sorted = actions.map(a => a.ms).sort((a, b) => a - b);
  return sorted.length ? { n: sorted.length, meanMs: round(total(sorted) / sorted.length),
    p50Ms: quantile(sorted, .5), p95Ms: quantile(sorted, .95), maxMs: quantile(sorted, 1) } : null;
}

function analyze(run, scenario, actions) {
  const { startMs, endMs } = scenario;
  const wallMs = endMs - startMs;
  if (!(wallMs > 0 && actions.length)) throw new Error("Navigation scenario has no duration or interactions");
  const whole = [];
  let estimatedCpuMs = 0, coveredWallMs = 0;
  const appCpuMsByRole = new Map();
  let estimatedDwmCpuMs = 0, dwmCoveredWallMs = 0;
  const roles = run.processRoles ?? {};
  for (let i = 1; i < run.samples.length; i++) {
    const previous = run.samples[i - 1], current = run.samples[i];
    const from = counterWallMs(previous), to = counterWallMs(current);
    if (from === null || to === null) continue;
    const overlap = Math.min(endMs, to) - Math.max(startMs, from);
    if (overlap <= 0) continue;
    const byGroup = Object.fromEntries(groups.map(g => [g, processDelta(previous, current, g, roles)]));
    if (!byGroup.unfour || !byGroup.webview2) continue;
    const spanMs = to - from;
    const cpuMs = byGroup.unfour.cpuMs + byGroup.webview2.cpuMs;
    const weight = overlap / spanMs;
    estimatedCpuMs += cpuMs * weight;
    for (const group of [byGroup.unfour, byGroup.webview2]) {
      for (const process of group.processes) {
        const role = process.group === "unfour" ? "unfour" : `webview2.${process.role ?? "unknown"}`;
        appCpuMsByRole.set(role, (appCpuMsByRole.get(role) ?? 0) + process.cpuMs * weight);
      }
    }
    if (byGroup.dwm) {
      estimatedDwmCpuMs += byGroup.dwm.cpuMs * weight;
      dwmCoveredWallMs += overlap;
    }
    coveredWallMs += overlap;
    if (from >= startMs && to <= endMs) {
      whole.push({ previous, current, byGroup, cpuMs, appPct: byGroup.unfour.pct + byGroup.webview2.pct });
    }
  }
  if (!whole.length) throw new Error("No complete, PID-stable navigation counter intervals");
  const rates = whole.map(i => i.appPct).sort((a, b) => a - b);
  const peak = whole.reduce((a, b) => a.appPct >= b.appPct ? a : b);
  const { previous, current } = peak;
  const peakFrom = counterWallMs(previous), peakTo = counterWallMs(current);
  const timestamped = actions.every(i => Number.isFinite(i.startMs) && Number.isFinite(i.endMs));
  const peakActions = timestamped ? actions.filter(i => i.startMs < peakTo && i.endMs > peakFrom) : null;
  const clickGaps = timestamped ? actions.slice(1).map((a, i) => a.startMs - actions[i].startMs) : [];
  if (clickGaps.some(gap => gap < 0)) throw new Error("Out-of-order navigation events");
  clickGaps.sort((a, b) => a - b);
  const countsByTarget = items => Object.fromEntries([...new Set(items.map(i => i.target))]
    .map(target => [target, items.filter(i => i.target === target).length]));
  const peakProcesses = groups.flatMap(g => peak.byGroup[g]?.processes ?? [])
    .sort((a, b) => b.cpuMs - a.cpuMs)
    .map(p => ({ ...p, cpuMs: round(p.cpuMs),
      hostPct: round(100 * p.cpuMs / peak.byGroup[p.group].clockMs / current.logicalProcessors),
      appSharePct: p.group !== "dwm" && peak.cpuMs ? round(100 * p.cpuMs / peak.cpuMs) : null }));
  const mean = Object.fromEntries(groups.map(group => {
    const valid = whole.map(i => i.byGroup[group]).filter(Boolean);
    return [group, valid.length ? 100 * total(valid.map(v => v.cpuMs)) /
      total(valid.map(v => v.clockMs)) / current.logicalProcessors : null];
  }));
  const meanHostPct = Object.fromEntries(groups.map(g => [g, mean[g] === null ? null : round(mean[g])]));
  const completeCoverage = coveredWallMs === wallMs;
  return {
    scenario: scenario.name, actions: actions.length, wallMs, actionsPerSecond: round(1000 * actions.length / wallMs),
    actualClickGapMs: clickGaps.length ? { min: round(clickGaps[0]), p50: quantile(clickGaps, .5),
      p95: quantile(clickGaps, .95), max: round(clickGaps.at(-1)) } : null,
    latency: latency(actions),
    byTarget: Object.fromEntries(Object.keys(countsByTarget(actions)).map(target => [target, latency(actions.filter(a => a.target === target))])),
    completeIntervals: whole.length, meanHostPct, appMeanHostPct: round(mean.unfour + mean.webview2),
    intervalAppHostPct: { p50: quantile(rates, .5), p95: quantile(rates, .95),
      secondHighest: rates.length > 1 ? round(rates.at(-2)) : null },
    coveredWallMs, estimatedAppCpuMs: completeCoverage ? round(estimatedCpuMs) : null,
    estimatedAppCpuMsPerAction: completeCoverage ? round(estimatedCpuMs / actions.length) : null,
    // Keep contributions unrounded so their sum reproduces the displayed app total.
    estimatedAppCpuMsPerActionByRole: completeCoverage ? Object.fromEntries(
      [...appCpuMsByRole].map(([role, ms]) => [role, ms / actions.length]),
    ) : null,
    estimatedDwmCpuMsPerAction: dwmCoveredWallMs === wallMs ? round(estimatedDwmCpuMs / actions.length) : null,
    peak: {
      appHostPct: round(peak.appPct),
      fromUtc: new Date(peakFrom).toISOString(), toUtc: new Date(peakTo).toISOString(),
      offsetFromStartMs: round(peakFrom - startMs), durationMs: round(peakTo - peakFrom),
      processCpuMs: round(peak.cpuMs), processes: peakProcesses,
      overlappingActions: peakActions && countsByTarget(peakActions),
      completedActions: timestamped ? actions.filter(i => i.endMs > peakFrom && i.endMs <= peakTo).length : null,
    },
  };
}

const results = [];
for (const file of files) {
  const run = JSON.parse(await readFile(file, "utf8"));
  const scenes = run.scenarios.filter(s => /navigat/i.test(s.name));
  if (!scenes.length) throw new Error(`No navigation scenario in ${file}`);
  const all = run.interactions.filter(i => i.action === "navigate");
  for (const scene of scenes) {
    const actions = all.filter(i => {
      if (i.scenario) return i.scenario === scene.name;
      if (scenes.length === 1) return true;
      if (Number.isFinite(i.startMs)) return scene.startMs <= i.startMs && i.startMs < scene.endMs;
      throw new Error(`Multiple navigation scenarios need timestamps or scenario labels in ${file}`);
    });
    results.push({ file: basename(file), ...analyze(run, scene, actions) });
  }
}
console.log(JSON.stringify(results, null, 2));
