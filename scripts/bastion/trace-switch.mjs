// Diagnostic captures use an isolated instance with synthetic workspace data.
// Trace capture is separate from the uninstrumented latency and CPU samples.
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, parse } from "node:path";
import { pipeline } from "node:stream/promises";
import { gzipSync } from "node:zlib";

const categories = [
  "blink.user_timing", "devtools.timeline", "disabled-by-default-devtools.timeline",
  "disabled-by-default-devtools.timeline.frame", "toplevel", "blink",
  "cc", "gpu", "viz", "v8",
];

async function saveTrace(session, handle, path) {
  async function* chunks() {
    while (true) {
      const chunk = await session.send("IO.read", { handle, size: 1024 * 1024 });
      if (chunk.data) yield Buffer.from(chunk.data, chunk.base64Encoded ? "base64" : "utf8");
      if (chunk.eof) return;
    }
  }
  try {
    await pipeline(chunks(), createWriteStream(path, { flags: "wx" }));
  } finally {
    await session.send("IO.close", { handle });
  }
}

/** Record one WebView renderer JS profile and the associated Chromium trace. */
export async function startSwitchTrace(page, label, resultFile) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(label)) throw new Error("Invalid trace label");
  const { dir, name } = parse(resultFile);
  const prefix = join(dir, name + "." + label);
  const traceFile = prefix + ".trace.json.gz";
  const profileFile = prefix + ".cpuprofile.json.gz";
  await mkdir(dirname(traceFile), { recursive: true });
  const session = await page.context().newCDPSession(page);
  const mark = (suffix) => page.evaluate((name) => { performance.mark(name); }, "unfour-trace:" + label + ":" + suffix);
  try {
    await session.send("Profiler.enable");
    await session.send("Profiler.setSamplingInterval", { interval: 1000 });
    await session.send("Profiler.start");
    await session.send("Tracing.start", {
      transferMode: "ReturnAsStream", streamFormat: "json", streamCompression: "gzip",
      traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: categories, excludedCategories: ["*"] },
    });
    await mark("start");
  } catch (error) {
    await session.detach();
    throw error;
  }
  return async () => {
    try {
      await mark("end");
      const complete = once(session, "Tracing.tracingComplete", { signal: AbortSignal.timeout(60_000) });
      const [{ profile }, [{ stream, dataLossOccurred }]] = await Promise.all([
        session.send("Profiler.stop"), complete, session.send("Tracing.end"),
      ]);
      if (!stream) throw new Error("Chromium returned no trace stream");
      await saveTrace(session, stream, traceFile);
      await writeFile(profileFile, gzipSync(JSON.stringify(profile)), { flag: "wx" });
      if (dataLossOccurred) throw new Error("Chromium dropped trace events in " + traceFile);
      return { traceFile, profileFile };
    } finally {
      await session.detach();
    }
  };
}
