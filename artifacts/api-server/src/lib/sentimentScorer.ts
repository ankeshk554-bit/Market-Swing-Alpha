// Keyword-based financial sentiment scorer — no external API needed
// Returns a score from -100 (very bearish) to +100 (very bullish)

const BULLISH_KEYWORDS: Array<[string, number]> = [
  // Strong bullish
  ["record high", 90], ["all-time high", 90], ["blowout", 85], ["beat estimates", 80],
  ["beats expectations", 80], ["strong buy", 80], ["upgrade", 75], ["outperform", 75],
  ["raised guidance", 75], ["above estimates", 75], ["profit surge", 85], ["revenue surge", 80],
  // Moderate bullish
  ["rally", 60], ["breakout", 65], ["surge", 65], ["soar", 65], ["jump", 60], ["climb", 55],
  ["gain", 50], ["rise", 45], ["positive", 45], ["growth", 50], ["profit", 55], ["bullish", 70],
  ["buy", 50], ["increase", 45], ["higher", 40], ["recovery", 55], ["rebound", 60],
  ["expansion", 50], ["acquisition", 45], ["dividend", 50], ["buyback", 55],
  ["strong results", 70], ["strong earnings", 70], ["strong revenue", 65], ["exceeded", 65],
  ["outperformed", 65], ["market share", 45], ["new contract", 55], ["partnership", 45],
  ["approval", 60], ["cleared", 55], ["regulatory clearance", 60], ["launches", 40],
  ["wins", 55], ["awarded", 55], ["confidence", 40], ["optimistic", 55], ["upbeat", 60],
  ["robust", 55], ["resilient", 50], ["momentum", 50], ["targets raised", 70],
  // Mild bullish
  ["stable", 25], ["steady", 25], ["maintain", 20], ["meets", 30], ["inline", 25],
];

const BEARISH_KEYWORDS: Array<[string, number]> = [
  // Strong bearish
  ["fraud", -90], ["default", -90], ["bankruptcy", -90], ["crash", -85], ["collapse", -85],
  ["scandal", -85], ["investigation", -75], ["probe", -75], ["sebi action", -80],
  ["regulatory action", -75], ["miss estimates", -80], ["below estimates", -80],
  ["downgrade", -75], ["sell rating", -75], ["profit warning", -85], ["revenue miss", -80],
  ["guidance cut", -80], ["layoffs", -65], ["fired", -70], ["ceo resigns", -70],
  // Moderate bearish
  ["plunge", -70], ["crash", -80], ["fall", -55], ["drop", -55], ["decline", -55],
  ["loss", -60], ["slump", -65], ["tumble", -65], ["sink", -60], ["weak", -50],
  ["disappointing", -65], ["concern", -50], ["warning", -60], ["risk", -40],
  ["volatile", -40], ["uncertainty", -45], ["headwinds", -55], ["pressure", -50],
  ["slowdown", -55], ["contraction", -65], ["debt", -45], ["liability", -45],
  ["penalty", -65], ["fine", -60], ["class action", -75], ["lawsuit", -70],
  ["bearish", -70], ["sell", -55], ["underperform", -65], ["underweight", -60],
  ["cut", -50], ["reduce", -45], ["lower", -40], ["miss", -55], ["shortfall", -65],
  // Mild bearish
  ["caution", -30], ["slow", -30], ["flat", -20], ["mixed", -20], ["volatile", -35],
];

const NEGATORS = ["not", "no", "never", "without", "avoid", "despite", "although", "but", "however"];

export interface SentimentResult {
  score: number;             // -100 to 100
  label: "BULLISH" | "BEARISH" | "NEUTRAL";
  strength: "STRONG" | "MODERATE" | "WEAK";
  matchedBullish: string[];
  matchedBearish: string[];
}

export function scoreHeadline(text: string): SentimentResult {
  const lower = text.toLowerCase();
  const words = lower.split(/\s+/);

  let score = 0;
  const matchedBullish: string[] = [];
  const matchedBearish: string[] = [];

  // Check negators — if negator immediately before/after a keyword, flip it
  function hasNearbyNegator(kw: string): boolean {
    const kwIdx = lower.indexOf(kw);
    if (kwIdx === -1) return false;
    const surrounding = lower.slice(Math.max(0, kwIdx - 40), kwIdx);
    return NEGATORS.some(neg => surrounding.split(/\s+/).slice(-5).includes(neg));
  }

  for (const [kw, weight] of BULLISH_KEYWORDS) {
    if (lower.includes(kw)) {
      const flip = hasNearbyNegator(kw);
      score += flip ? weight * -0.5 : weight;
      matchedBullish.push(kw);
    }
  }

  for (const [kw, weight] of BEARISH_KEYWORDS) {
    if (lower.includes(kw)) {
      const flip = hasNearbyNegator(kw);
      score += flip ? weight * -0.5 : weight;
      matchedBearish.push(kw);
    }
  }

  // Clamp to -100..100
  score = Math.max(-100, Math.min(100, score));
  const rounded = parseFloat(score.toFixed(1));

  const label: SentimentResult["label"] =
    rounded >= 20 ? "BULLISH" : rounded <= -20 ? "BEARISH" : "NEUTRAL";

  const abs = Math.abs(rounded);
  const strength: SentimentResult["strength"] =
    abs >= 60 ? "STRONG" : abs >= 25 ? "MODERATE" : "WEAK";

  return { score: rounded, label, strength, matchedBullish, matchedBearish };
}

export function aggregateSentiment(scores: number[]): {
  overall: number;
  label: "BULLISH" | "BEARISH" | "NEUTRAL";
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
} {
  if (scores.length === 0) {
    return { overall: 0, label: "NEUTRAL", bullishCount: 0, bearishCount: 0, neutralCount: 0 };
  }
  // Weight recent articles more (assume array is ordered newest first)
  let weighted = 0;
  let totalWeight = 0;
  scores.forEach((s, i) => {
    const w = 1 / (i + 1); // newer = higher weight
    weighted += s * w;
    totalWeight += w;
  });
  const overall = parseFloat((weighted / totalWeight).toFixed(1));
  const label = overall >= 15 ? "BULLISH" : overall <= -15 ? "BEARISH" : "NEUTRAL";
  const bullishCount = scores.filter(s => s >= 20).length;
  const bearishCount = scores.filter(s => s <= -20).length;
  const neutralCount = scores.filter(s => s > -20 && s < 20).length;
  return { overall, label, bullishCount, bearishCount, neutralCount };
}
