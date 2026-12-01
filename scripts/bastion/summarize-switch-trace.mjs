// node scripts/bastion/summarize-switch-trace.mjs RUN.LABEL.trace.json.gz [fromMark toMark]
// Optional marks select each matching pair (e.g. event -> first-ready or event -> frame).
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

const [traceFile, fromMark, toMark] = process.argv.slice(2);
if (!traceFile?.endsWith(".trace.json.gz") || Boolean(fromMark) !== Boolean(toMark)) {
  throw new Error("Usage: node scripts/bastion/summarize-switch-trace.mjs <run.label.trace.json.gz> [fromMark toMark]");
}
const load = async path => JSON.parse(gunzipSync(await readFile(path)));
const { traceEvents } = await load(traceFile);
const profile = await load(traceFile.replace(/\.trace\.json\.gz$/, ".cpuprofile.json.gz"));
const marks = traceEvents.filter(e => e.cat?.includes("blink.user_timing") && ["I", "i", "R"].includes(e.ph))
  .sort((a, b) => a.ts - b.ts);
const start = marks.find(e => e.name.startsWith("unfour-trace:") && e.name.endsWith(":start"));
if (!start) throw new Error("Missing renderer start mark; cannot attribute the capture to the target page");
const rendererMark = e => e.pid === start.pid && e.tid === start.tid;
const endName = start.name.slice(0, -5) + "end";
const end = marks.find(e => rendererMark(e) && e.name === endName);
if (!end) throw new Error("Missing renderer end mark");
const pageMarks = marks.filter(e => rendererMark(e) && e.ts >= start.ts && e.ts <= end.ts);
const ms = us => Math.round(us / 100) / 10;

function windows() {
  if (!fromMark) return [[start.ts, end.ts]];
  let pending;
  const pairs = [];
  for (const mark of pageMarks) {
    if (mark.name === fromMark) {
      if (pending !== undefined) throw new Error("Unpaired start mark: " + fromMark);
      pending = mark.ts;
    } else if (mark.name === toMark && pending !== undefined) {
      pairs.push([pending, mark.ts]);
      pending = undefined;
    }
  }
  if (!pairs.length || pending !== undefined) throw new Error("Could not pair " + fromMark + " and " + toMark);
  return pairs;
}

// The first matching class owns time when nested events overlap. These union
// times are renderer-main wall time and exclude GPU/raster-worker execution.
const stages = [
  ["stylesheet", /ParseAuthorStyleSheet|ParseStyleSheet/],
  ["style", /UpdateLayoutTree|RecalculateStyles|Document::updateStyle/],
  ["layout", /^(Layout|LocalFrameView::performLayout)$/],
  ["paintPrepare", /^PrePaint$|^Layerize$/],
  ["paint", /^Paint$|^PaintImage$/],
  ["script", /FunctionCall|EventDispatch|EvaluateScript|RunMicrotasks|TimerFire|FireAnimationFrame|^V8.Execute$/],
  ["otherTask", /(^|::)RunTask$|ProcessTaskFromWorkQueue/],
];
const mainEvents = traceEvents.filter(e => rendererMark(e) && e.ph === "X" && e.dur > 0);
const processNames = new Map(traceEvents.filter(e => e.ph === "M" && e.name === "process_name").map(e => [e.pid, e.args.name]));
const threadNames = new Map(traceEvents.filter(e => e.ph === "M" && e.name === "thread_name")
  .map(e => [e.pid + "/" + e.tid, e.args.name]));
const frameEvents = traceEvents.filter(e => /^(BeginFrame|DrawFrame|DroppedFrame|Commit|ActivateLayerTree|RasterTask|SubmitCompositorFrame|Display::DrawAndSwap)$/.test(e.name));
const gpuEvents = traceEvents.filter(e => e.ph === "X" && e.dur > 0 && processNames.get(e.pid) === "GPU Process" &&
  /Skia|DawnPlatform|RasterDecoderImpl|DrawAndSwap|SwapBuffers/.test(e.name));
const nodes = new Map(profile.nodes.map(n => [n.id, n]));
const parents = new Map();
for (const n of profile.nodes) for (const child of n.children ?? []) parents.set(child, n.id);
const samples = [];
let time = profile.startTime;
for (let i = 0; i < (profile.samples?.length ?? 0); i++) {
  time += profile.timeDeltas[i];
  samples.push({ ts: time, id: profile.samples[i] });
}
function frameName(node) {
  const f = node.callFrame;
  const path = f.url?.split(/[?#]/)[0].split("/").slice(-2).join("/");
  return (f.functionName || "(anonymous)") + (path ? " @ " + path + ":" + (f.lineNumber + 1) + ":" + (f.columnNumber + 1) : "");
}
function hotStacks(lo, hi) {
  const counts = new Map();
  let sampleCount = 0;
  for (const sample of samples) {
    if (sample.ts < lo || sample.ts >= hi) continue;
    sampleCount++;
    const stack = [];
    for (let id = sample.id; nodes.has(id) && stack.length < 4; id = parents.get(id)) {
      stack.push(frameName(nodes.get(id)));
    }
    const key = stack.join(" <- ");
    counts.set(key, 1 + (counts.get(key) ?? 0));
  }
  return { sampleCount, topStacks: Object.fromEntries([...counts].sort((a, b) => b[1] - a[1]).slice(0, 8)) };
}

function summarize([lo, hi]) {
  const boundaries = [];
  const byName = new Map();
  for (const event of mainEvents) {
    const a = Math.max(lo, event.ts), b = Math.min(hi, event.ts + event.dur);
    if (a >= b) continue;
    const stage = stages.findIndex(([, pattern]) => pattern.test(event.name));
    if (stage !== -1) boundaries.push([a, stage, 1], [b, stage, -1]);
    const previous = byName.get(event.name) ?? { count: 0, us: 0, maxUs: 0 };
    previous.count++;
    previous.us += b - a;
    previous.maxUs = Math.max(previous.maxUs, b - a);
    byName.set(event.name, previous);
  }
  const active = stages.map(() => 0), totals = stages.map(() => 0);
  let tick = lo;
  for (const [at, stage, direction] of boundaries.sort((a, b) => a[0] - b[0])) {
    const highest = active.findIndex(count => count > 0);
    if (highest !== -1) totals[highest] += at - tick;
    tick = at;
    active[stage] += direction;
  }
  const graphics = {};
  for (const event of frameEvents) {
    if (event.ts < lo || event.ts >= hi || event.ph === "E" || event.ph === "e") continue;
    const key = (processNames.get(event.pid) ?? "process") + "/" + event.pid + "/" + event.name;
    graphics[key] = (graphics[key] ?? 0) + 1;
  }
  // Keep the longest overlapping span per operation and thread name. GPU
  // worker, raster-flush and render-pass spans often overlap one another.
  const longestGpu = new Map();
  for (const e of gpuEvents) {
    const overlapUs = Math.min(hi, e.ts + e.dur) - Math.max(lo, e.ts);
    if (overlapUs <= 0) continue;
    const thread = threadNames.get(e.pid + "/" + e.tid), key = thread + "/" + e.name;
    if ((longestGpu.get(key)?.overlapMs ?? -1) >= ms(overlapUs)) continue;
    longestGpu.set(key, { event: e.name, pid: e.pid, tid: e.tid, thread,
      startMs: ms(e.ts - lo), durationMs: ms(e.dur), overlapMs: ms(overlapUs) });
  }
  const gpuSpans = [...longestGpu.values()].sort((a, b) => b.overlapMs - a.overlapMs).slice(0, 10);
  return {
    startMs: ms(lo - start.ts), durationMs: ms(hi - lo),
    rendererMainExclusiveMs: Object.fromEntries(stages.map(([name], i) => [name, ms(totals[i])])),
    unclassifiedOrBetweenTasksMs: ms(hi - lo - totals.reduce((a, b) => a + b, 0)),
    rendererMainInclusiveTop: [...byName].sort((a, b) => b[1].us - a[1].us).slice(0, 16)
      .map(([event, {count, us, maxUs}]) => ({event, count, totalMs: ms(us), maxMs: ms(maxUs)})),
    graphicsEventCounts: graphics, gpuProcessLongestSpans: gpuSpans, jsProfile: hotStacks(lo, hi),
  };
}

console.log(JSON.stringify({
  traceFile, renderer: { pid: start.pid, tid: start.tid },
  marks: pageMarks.map(e => ({ name: e.name, atMs: ms(e.ts - start.ts) })),
  profileCoversTraceMarks: profile.startTime <= start.ts && profile.endTime >= end.ts,
  windows: windows().map(summarize),
}, null, 2));
