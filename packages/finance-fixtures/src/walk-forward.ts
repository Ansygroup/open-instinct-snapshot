// Copyright (c) the project owner
// Original Open Instinct chronological split helper; no training/test rows are shuffled.

export interface WalkForwardOptions {
  readonly trainSize: number;
  readonly testSize: number;
  readonly stepSize?: number;
  readonly expanding?: boolean;
}

export interface WalkForwardWindow<T> {
  readonly index: number;
  readonly trainStart: number;
  readonly trainEnd: number;
  readonly testStart: number;
  readonly testEnd: number;
  readonly train: readonly T[];
  readonly test: readonly T[];
}

const MAX_SERIES = 1_000_000;
const MAX_WINDOWS = 10_000;
function positiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_SERIES) throw new RangeError(`${label} must be an integer from 1 to ${MAX_SERIES}`);
  return value;
}

/**
 * Produce chronological rolling or expanding train/test windows. `trainEnd === testStart`
 * and every test row follows all rows in its training slice; no row is shuffled or leaked.
 */
export function walkForwardWindows<T>(series: readonly T[], options: WalkForwardOptions): readonly WalkForwardWindow<T>[] {
  if (!Array.isArray(series) || series.length > MAX_SERIES) throw new RangeError(`series must contain at most ${MAX_SERIES} observations`);
  const trainSize = positiveInteger(options.trainSize, "trainSize");
  const testSize = positiveInteger(options.testSize, "testSize");
  const stepSize = positiveInteger(options.stepSize ?? testSize, "stepSize");
  const expanding = options.expanding ?? false;
  if (typeof expanding !== "boolean") throw new TypeError("expanding must be a boolean");
  if (series.length < trainSize + testSize) throw new RangeError("series is too short for one train/test window");
  const windows: WalkForwardWindow<T>[] = [];
  for (let testStart = trainSize; testStart + testSize <= series.length; testStart += stepSize) {
    if (windows.length >= MAX_WINDOWS) throw new RangeError(`walk-forward output exceeds ${MAX_WINDOWS} windows`);
    const trainStart = expanding ? 0 : testStart - trainSize;
    const testEnd = testStart + testSize;
    windows.push(Object.freeze({
      index: windows.length,
      trainStart,
      trainEnd: testStart,
      testStart,
      testEnd,
      train: Object.freeze(series.slice(trainStart, testStart)),
      test: Object.freeze(series.slice(testStart, testEnd)),
    }));
  }
  return Object.freeze(windows);
}
