// Technical indicator calculations from OHLCV data

export interface OHLCVBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ComputedIndicators {
  rsi14: number | null;
  macdLine: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  adx14: number | null;
  atr14: number | null;
  volumeRatio: number | null;
  stochK: number | null;
  stochD: number | null;
}

function ema(values: number[], period: number): number[] {
  if (values.length < period) return [];
  const k = 2 / (period + 1);
  const result: number[] = [];
  let prevEma = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  result.push(prevEma);
  for (let i = period; i < values.length; i++) {
    prevEma = values[i] * k + prevEma * (1 - k);
    result.push(prevEma);
  }
  return result;
}

function sma(values: number[], period: number): number[] {
  const result: number[] = [];
  for (let i = period - 1; i < values.length; i++) {
    const slice = values.slice(i - period + 1, i + 1);
    result.push(slice.reduce((a, b) => a + b, 0) / period);
  }
  return result;
}

function stdDev(values: number[], mean: number): number {
  const variance = values.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / values.length;
  return Math.sqrt(variance);
}

export function computeRSI(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  const gains: number[] = [];
  const losses: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    gains.push(delta > 0 ? delta : 0);
    losses.push(delta < 0 ? Math.abs(delta) : 0);
  }
  // Initial avg
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period;
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return parseFloat((100 - 100 / (1 + rs)).toFixed(2));
}

export function computeMACD(closes: number[]): { macdLine: number | null; macdSignal: number | null; macdHistogram: number | null } {
  if (closes.length < 35) return { macdLine: null, macdSignal: null, macdHistogram: null };
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const offset = closes.length - Math.min(ema12.length, ema26.length);
  const macdValues: number[] = [];
  const len = Math.min(ema12.length, ema26.length);
  for (let i = 0; i < len; i++) {
    macdValues.push(ema12[ema12.length - len + i] - ema26[ema26.length - len + i]);
  }
  if (macdValues.length < 9) return { macdLine: null, macdSignal: null, macdHistogram: null };
  const signalValues = ema(macdValues, 9);
  const macdLine = macdValues[macdValues.length - 1];
  const macdSignal = signalValues[signalValues.length - 1];
  return {
    macdLine: parseFloat(macdLine.toFixed(4)),
    macdSignal: parseFloat(macdSignal.toFixed(4)),
    macdHistogram: parseFloat((macdLine - macdSignal).toFixed(4)),
  };
}

export function computeEMAs(closes: number[]): { ema20: number | null; ema50: number | null; ema200: number | null } {
  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const e200 = ema(closes, 200);
  return {
    ema20: e20.length > 0 ? parseFloat(e20[e20.length - 1].toFixed(2)) : null,
    ema50: e50.length > 0 ? parseFloat(e50[e50.length - 1].toFixed(2)) : null,
    ema200: e200.length > 0 ? parseFloat(e200[e200.length - 1].toFixed(2)) : null,
  };
}

export function computeBollingerBands(closes: number[], period = 20, stdDevMultiple = 2): { bbUpper: number | null; bbMiddle: number | null; bbLower: number | null } {
  if (closes.length < period) return { bbUpper: null, bbMiddle: null, bbLower: null };
  const slice = closes.slice(closes.length - period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const sd = stdDev(slice, mean);
  return {
    bbUpper: parseFloat((mean + stdDevMultiple * sd).toFixed(2)),
    bbMiddle: parseFloat(mean.toFixed(2)),
    bbLower: parseFloat((mean - stdDevMultiple * sd).toFixed(2)),
  };
}

export function computeATR(bars: OHLCVBar[], period = 14): number | null {
  if (bars.length < period + 1) return null;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const hl = bars[i].high - bars[i].low;
    const hc = Math.abs(bars[i].high - bars[i - 1].close);
    const lc = Math.abs(bars[i].low - bars[i - 1].close);
    trs.push(Math.max(hl, hc, lc));
  }
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return parseFloat(atr.toFixed(2));
}

export function computeADX(bars: OHLCVBar[], period = 14): number | null {
  if (bars.length < period * 2 + 1) return null;
  const plusDM: number[] = [];
  const minusDM: number[] = [];
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const upMove = bars[i].high - bars[i - 1].high;
    const downMove = bars[i - 1].low - bars[i].low;
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0);
    const hl = bars[i].high - bars[i].low;
    const hc = Math.abs(bars[i].high - bars[i - 1].close);
    const lc = Math.abs(bars[i].low - bars[i - 1].close);
    trs.push(Math.max(hl, hc, lc));
  }
  // Wilder smoothing
  let smoothTR = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothPlusDM = plusDM.slice(0, period).reduce((a, b) => a + b, 0);
  let smoothMinusDM = minusDM.slice(0, period).reduce((a, b) => a + b, 0);
  const dxValues: number[] = [];
  for (let i = period; i < trs.length; i++) {
    smoothTR = smoothTR - smoothTR / period + trs[i];
    smoothPlusDM = smoothPlusDM - smoothPlusDM / period + plusDM[i];
    smoothMinusDM = smoothMinusDM - smoothMinusDM / period + minusDM[i];
    const plusDI = (smoothPlusDM / smoothTR) * 100;
    const minusDI = (smoothMinusDM / smoothTR) * 100;
    const diSum = plusDI + minusDI;
    if (diSum === 0) { dxValues.push(0); continue; }
    dxValues.push(Math.abs(plusDI - minusDI) / diSum * 100);
  }
  if (dxValues.length < period) return null;
  const adx = dxValues.slice(dxValues.length - period).reduce((a, b) => a + b, 0) / period;
  return parseFloat(adx.toFixed(2));
}

export function computeStochastic(bars: OHLCVBar[], kPeriod = 14, dPeriod = 3): { stochK: number | null; stochD: number | null } {
  if (bars.length < kPeriod + dPeriod) return { stochK: null, stochD: null };
  const kValues: number[] = [];
  for (let i = kPeriod - 1; i < bars.length; i++) {
    const slice = bars.slice(i - kPeriod + 1, i + 1);
    const highestHigh = Math.max(...slice.map(b => b.high));
    const lowestLow = Math.min(...slice.map(b => b.low));
    const range = highestHigh - lowestLow;
    kValues.push(range === 0 ? 50 : ((bars[i].close - lowestLow) / range) * 100);
  }
  const dValues = sma(kValues, dPeriod);
  return {
    stochK: parseFloat(kValues[kValues.length - 1].toFixed(2)),
    stochD: dValues.length > 0 ? parseFloat(dValues[dValues.length - 1].toFixed(2)) : null,
  };
}

export function computeVolumeRatio(volumes: number[], period = 20): number | null {
  if (volumes.length < period + 1) return null;
  const avgVol = volumes.slice(volumes.length - period - 1, volumes.length - 1).reduce((a, b) => a + b, 0) / period;
  if (avgVol === 0) return null;
  return parseFloat((volumes[volumes.length - 1] / avgVol).toFixed(2));
}

// ─── VWAP ────────────────────────────────────────────────────────────────────

export interface VWAPBar {
  date: string;
  vwap: number;
  upper1: number;
  lower1: number;
  upper2: number;
  lower2: number;
}

export function computeCumulativeVWAP(bars: OHLCVBar[]): VWAPBar[] {
  const results: VWAPBar[] = [];
  let cumTPV = 0;
  let cumVol = 0;
  let sumSqDev = 0;
  for (const bar of bars) {
    const tp = (bar.high + bar.low + bar.close) / 3;
    cumTPV += tp * bar.volume;
    cumVol += bar.volume;
    const vwap = cumVol > 0 ? cumTPV / cumVol : tp;
    sumSqDev += bar.volume > 0 ? bar.volume * Math.pow(tp - vwap, 2) : 0;
    const variance = cumVol > 0 ? sumSqDev / cumVol : 0;
    const sigma = Math.sqrt(variance);
    results.push({
      date: bar.date,
      vwap,
      upper1: vwap + sigma,
      lower1: vwap - sigma,
      upper2: vwap + 2 * sigma,
      lower2: vwap - 2 * sigma,
    });
  }
  return results;
}

export function computeAVWAP(bars: OHLCVBar[], anchorIndex: number): (number | null)[] {
  const results: (number | null)[] = new Array(anchorIndex).fill(null);
  let cumTPV = 0;
  let cumVol = 0;
  for (let i = anchorIndex; i < bars.length; i++) {
    const tp = (bars[i].high + bars[i].low + bars[i].close) / 3;
    cumTPV += tp * bars[i].volume;
    cumVol += bars[i].volume;
    results.push(cumVol > 0 ? cumTPV / cumVol : tp);
  }
  return results;
}

// ─── Order Flow ───────────────────────────────────────────────────────────────

export interface OrderFlowBar {
  date: string;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  cumulativeDelta: number;
}

export function computeOrderFlow(bars: OHLCVBar[]): OrderFlowBar[] {
  const results: OrderFlowBar[] = [];
  let cumDelta = 0;
  for (const bar of bars) {
    const range = bar.high - bar.low;
    let buyVol: number;
    let sellVol: number;
    if (range === 0) {
      buyVol = bar.volume / 2;
      sellVol = bar.volume / 2;
    } else {
      buyVol = bar.volume * (bar.close - bar.low) / range;
      sellVol = bar.volume * (bar.high - bar.close) / range;
    }
    const delta = buyVol - sellVol;
    cumDelta += delta;
    results.push({
      date: bar.date,
      buyVolume: Math.round(buyVol),
      sellVolume: Math.round(sellVol),
      delta: Math.round(delta),
      cumulativeDelta: Math.round(cumDelta),
    });
  }
  return results;
}

// ─── Volume Profile ──────────────────────────────────────────────────────────

export interface VolumeBucket {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  volume: number;
  isPoc: boolean;
  isValueArea: boolean;
}

export function computeVolumeProfile(bars: OHLCVBar[], numBuckets = 20): VolumeBucket[] {
  if (bars.length === 0) return [];
  const minPrice = Math.min(...bars.map(b => b.low));
  const maxPrice = Math.max(...bars.map(b => b.high));
  if (minPrice === maxPrice) return [];
  const bucketSize = (maxPrice - minPrice) / numBuckets;
  const buckets = new Array<number>(numBuckets).fill(0);

  for (const bar of bars) {
    const range = bar.high - bar.low;
    if (range === 0) {
      const idx = Math.min(Math.floor((bar.close - minPrice) / bucketSize), numBuckets - 1);
      buckets[idx] += bar.volume;
    } else {
      const startIdx = Math.max(0, Math.floor((bar.low - minPrice) / bucketSize));
      const endIdx = Math.min(numBuckets - 1, Math.floor((bar.high - minPrice) / bucketSize));
      const count = endIdx - startIdx + 1;
      for (let i = startIdx; i <= endIdx; i++) {
        buckets[i] += bar.volume / count;
      }
    }
  }

  const maxVol = Math.max(...buckets);
  const pocIdx = buckets.indexOf(maxVol);
  const totalVol = buckets.reduce((a, b) => a + b, 0);
  const vaTarget = totalVol * 0.7;
  let vaVol = buckets[pocIdx];
  let vaLow = pocIdx;
  let vaHigh = pocIdx;
  while (vaVol < vaTarget && (vaLow > 0 || vaHigh < numBuckets - 1)) {
    const upAdd = vaHigh < numBuckets - 1 ? buckets[vaHigh + 1] : -1;
    const downAdd = vaLow > 0 ? buckets[vaLow - 1] : -1;
    if (upAdd >= downAdd && vaHigh < numBuckets - 1) { vaHigh++; vaVol += buckets[vaHigh]; }
    else if (vaLow > 0) { vaLow--; vaVol += buckets[vaLow]; }
    else { vaHigh++; vaVol += buckets[vaHigh]; }
  }

  return buckets.map((vol, i) => ({
    priceLow: parseFloat((minPrice + i * bucketSize).toFixed(2)),
    priceHigh: parseFloat((minPrice + (i + 1) * bucketSize).toFixed(2)),
    priceMid: parseFloat((minPrice + (i + 0.5) * bucketSize).toFixed(2)),
    volume: Math.round(vol),
    isPoc: i === pocIdx,
    isValueArea: i >= vaLow && i <= vaHigh,
  }));
}

export function computeAllIndicators(bars: OHLCVBar[]): ComputedIndicators {
  const closes = bars.map(b => b.close);
  const volumes = bars.map(b => b.volume);
  return {
    rsi14: computeRSI(closes),
    ...computeMACD(closes),
    ...computeEMAs(closes),
    ...computeBollingerBands(closes),
    adx14: computeADX(bars),
    atr14: computeATR(bars),
    volumeRatio: computeVolumeRatio(volumes),
    ...computeStochastic(bars),
  };
}
