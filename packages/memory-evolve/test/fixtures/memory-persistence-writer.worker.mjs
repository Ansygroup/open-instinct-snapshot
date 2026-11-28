import { parentPort, workerData } from "node:worker_threads";
import { JsonFileMemoryBackend } from "../../src/persistence.ts";

// Align writers to reproduce the timestamp/PID collision in the old temp-file scheme.
Date.now = () => workerData.fixedNow;
parentPort?.postMessage("ready");
Atomics.wait(new Int32Array(workerData.gate), 0, 0);
new JsonFileMemoryBackend(workerData.filePath).save(workerData.snapshot);
