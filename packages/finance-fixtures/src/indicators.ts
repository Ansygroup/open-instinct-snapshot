// Copyright (c) the project owner
// Original Open Instinct implementation; conventional formulas are stated explicitly below.

import type { OhlcvBar } from "./types.js";

export const MAX_INDICATOR_POINTS = 1_000_000;
const MAX_ABS_VALUE = 1_000_000_000_000;
export type IndicatorSeries = readonly (number | null)[];

function validateSeries(values: readonly number[], label = "series"): void {
  if (!Array.isArray(values) || values.length > MAX_INDICATOR_POINTS) throw new RangeError(`${label} must contain at most ${MAX_INDICATOR_POINTS} observations`);
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > MAX_ABS_VALUE) {
      throw new TypeError(`${label}[${index}] must be a finite value within the supported magnitude`);
    }
  }
}

function periodValue(period: number, label = "period"): number {
  if (!Number.isSafeInteger(period) || period < 1 || period > MAX_INDICATOR_POINTS) throw new RangeError(`${label} must be an integer from 1 to ${MAX_INDICATOR_POINTS}`);
  return period;
}

/** Trailing arithmetic mean. Warm-up positions are null; the first value is at index period - 1. */
export function sma(values: readonly number[], period: number): IndicatorSeries {
  validateSeries(values);
  const window = periodValue(period);
  const result: (number | null)[] = Array(values.length).fill(null);
  let sum = 0;
  for (let index = 0; index < values.length; index += 1) {
    sum += values[index]!;
    if (index >= window) sum -= values[index - window]!;
    if (index >= window - 1) result[index] = sum / window;
  }
  return result;
}

/** EMA with alpha = 2/(period+1), seeded by the first period's SMA. */
export function ema(values: readonly number[], period: number): IndicatorSeries {
  validateSeries(values);
  const window = periodValue(period);
  const result: (number | null)[] = Array(values.length).fill(null);
  if (values.length < window) return result;
  let seedSum = 0;
  for (let index = 0; index < window; index += 1) seedSum += values[index]!;
  let current = seedSum / window;
  result[window - 1] = current;
  const alpha = 2 / (window + 1);
  for (let index = window; index < values.length; index += 1) {
    current += alpha * (values[index]! - current);
    result[index] = current;
  }
  return result;
}

/** Wilder RSI, seeded from the first period of close-to-close changes; output aligns with input closes. */
export function rsi(values: readonly number[], period: number): IndicatorSeries {
  validateSeries(values, "close series");
  const window = periodValue(period);
  const result: (number | null)[] = Array(values.length).fill(null);
  if (values.length <= window) return result;
  let averageGain = 0;
  let averageLoss = 0;
  for (let index = 1; index <= window; index += 1) {
    const change = values[index]! - values[index - 1]!;
    if (change > 0) averageGain += change;
    else averageLoss -= change;
  }
  averageGain /= window;
  averageLoss /= window;
  const valueAt = (gain: number, loss: number) => gain === 0 && loss === 0 ? 50 : loss === 0 ? 100 : gain === 0 ? 0 : 100 - 100 / (1 + gain / loss);
  result[window] = valueAt(averageGain, averageLoss);
  for (let index = window + 1; index < values.length; index += 1) {
    const change = values[index]! - values[index - 1]!;
    const gain = Math.max(change, 0);
    const loss = Math.max(-change, 0);
    averageGain = (averageGain * (window - 1) + gain) / window;
    averageLoss = (averageLoss * (window - 1) + loss) / window;
    result[index] = valueAt(averageGain, averageLoss);
  }
  return result;
}

export interface MacdResult {
  readonly macdLine: IndicatorSeries;
  readonly signalLine: IndicatorSeries;
  readonly histogram: IndicatorSeries;
}

/** MACD = fast EMA - slow EMA; signal is an EMA of valid MACD values, histogram = line - signal. */
export function macd(values: readonly number[], fastPeriod = 12, slowPeriod = 26, signalPeriod = 9): MacdResult {
  validateSeries(values);
  const fast = periodValue(fastPeriod, "fastPeriod");
  const slow = periodValue(slowPeriod, "slowPeriod");
  const signal = periodValue(signalPeriod, "signalPeriod");
  if (fast >= slow) throw new RangeError("fastPeriod must be less than slowPeriod");
  const fastLine = ema(values, fast);
  const slowLine = ema(values, slow);
  const macdLine: (number | null)[] = Array(values.length).fill(null);
  for (let index = 0; index < values.length; index += 1) {
    const left = fastLine[index];
    const right = slowLine[index];
    if (left !== null && left !== undefined && right !== null && right !== undefined) macdLine[index] = left - right;
  }
  const signalLine: (number | null)[] = Array(values.length).fill(null);
  const alpha = 2 / (signal + 1);
  let seen = 0;
  let seed = 0;
  let current: number | undefined;
  for (let index = 0; index < macdLine.length; index += 1) {
    const line = macdLine[index];
    if (line === null || line === undefined) continue;
    if (current === undefined) {
      seed += line;
      seen += 1;
      if (seen === signal) {
        current = seed / signal;
        signalLine[index] = current;
      }
    } else {
      current += alpha * (line - current);
      signalLine[index] = current;
    }
  }
  const histogram = macdLine.map((line, index) => {
    const signalValue = signalLine[index];
    return line === null || signalValue === null || line === undefined || signalValue === undefined ? null : line - signalValue;
  });
  return Object.freeze({ macdLine, signalLine, histogram });
}

function validateBars(bars: readonly OhlcvBar[]): void {
  if (!Array.isArray(bars) || bars.length > MAX_INDICATOR_POINTS) throw new RangeError(`bars must contain at most ${MAX_INDICATOR_POINTS} observations`);
  let previousStep = -1;
  for (let index = 0; index < bars.length; index += 1) {
    const bar = bars[index];
    if (!bar || !Number.isSafeInteger(bar.step) || bar.step < 0 || bar.step <= previousStep ||
        ![bar.open, bar.high, bar.low, bar.close, bar.volume].every(value => Number.isFinite(value) && Math.abs(value) <= MAX_ABS_VALUE) ||
        bar.volume < 0 || bar.high < Math.max(bar.open, bar.close, bar.low) || bar.low > Math.min(bar.open, bar.close, bar.high)) {
      throw new TypeError(`Invalid OHLCV bar at index ${index}`);
    }
    previousStep = bar.step;
  }
}

/** Wilder ATR using true range = max(high-low, |high-prevClose|, |low-prevClose|); first bar uses high-low. */
export function atr(bars: readonly OhlcvBar[], period: number): IndicatorSeries {
  validateBars(bars);
  const window = periodValue(period);
  const result: (number | null)[] = Array(bars.length).fill(null);
  if (bars.length < window) return result;
  const trueRanges = bars.map((bar, index) => {
    if (index === 0) return bar.high - bar.low;
    const previousClose = bars[index - 1]!.close;
    return Math.max(bar.high - bar.low, Math.abs(bar.high - previousClose), Math.abs(bar.low - previousClose));
  });
  let current = 0;
  for (let index = 0; index < window; index += 1) current += trueRanges[index]!;
  current /= window;
  result[window - 1] = current;
  for (let index = window; index < bars.length; index += 1) {
    current = (current * (window - 1) + trueRanges[index]!) / window;
    result[index] = current;
  }
  return result;
}

export interface BollingerBands {
  readonly middle: IndicatorSeries;
  readonly upper: IndicatorSeries;
  readonly lower: IndicatorSeries;
  /** (upper - lower) / middle; null when the warm-up is incomplete or middle is zero. */
  readonly bandwidth: IndicatorSeries;
}

/** Population-standard-deviation bands around the trailing SMA; standardDeviations defaults to 2. */
export function bollingerBands(values: readonly number[], period: number, standardDeviations = 2): BollingerBands {
  validateSeries(values);
  const window = periodValue(period);
  if (!Number.isFinite(standardDeviations) || standardDeviations <= 0 || standardDeviations > 10) throw new RangeError("standardDeviations must be greater than 0 and at most 10");
  const middle = sma(values, window);
  const upper: (number | null)[] = Array(values.length).fill(null);
  const lower: (number | null)[] = Array(values.length).fill(null);
  const bandwidth: (number | null)[] = Array(values.length).fill(null);
  let sum = 0;
  let sumSquares = 0;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]!;
    sum += value;
    sumSquares += value * value;
    if (index >= window) {
      const outgoing = values[index - window]!;
      sum -= outgoing;
      sumSquares -= outgoing * outgoing;
    }
    if (index < window - 1) continue;
    const mean = middle[index]!;
    const variance = Math.max(0, sumSquares / window - (sum / window) ** 2);
    const width = standardDeviations * Math.sqrt(variance);
    upper[index] = mean + width;
    lower[index] = mean - width;
    if (mean !== 0) bandwidth[index] = (2 * width) / mean;
  }
  return Object.freeze({ middle, upper, lower, bandwidth });
}
