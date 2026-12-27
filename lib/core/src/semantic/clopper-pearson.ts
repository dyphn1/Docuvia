const BETA_FRACTION_EPSILON = 3e-14;
const BETA_FRACTION_MAX_ITERATIONS = 200;
const BETA_FRACTION_MIN_VALUE = 1e-300;
const BETA_INVERSE_ITERATIONS = 64;
const LANCZOS_COEFFICIENTS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028,
  771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
] as const;
const LANCZOS_G = 7;
const LOG_TWO_PI_HALF = 0.9189385332046727;
const ONE_SIDED_ALPHA = 0.05;

function logGamma(value: number): number {
  if (value < 0.5)
    return (
      Math.log(Math.PI) -
      Math.log(Math.sin(Math.PI * value)) -
      logGamma(1 - value)
    );
  const shifted = value - 1;
  let sum = LANCZOS_COEFFICIENTS[0];
  for (let index = 1; index < LANCZOS_COEFFICIENTS.length; index += 1) {
    sum += LANCZOS_COEFFICIENTS[index] / (shifted + index);
  }
  const t = shifted + LANCZOS_G + 0.5;
  return LOG_TWO_PI_HALF + (shifted + 0.5) * Math.log(t) - t + Math.log(sum);
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const sum = a + b;
  const aPlusOne = a + 1;
  const aMinusOne = a - 1;
  let c = 1;
  let d = 1 - (sum * x) / aPlusOne;
  if (Math.abs(d) < BETA_FRACTION_MIN_VALUE) d = BETA_FRACTION_MIN_VALUE;
  d = 1 / d;
  let result = d;

  for (
    let iteration = 1;
    iteration <= BETA_FRACTION_MAX_ITERATIONS;
    iteration += 1
  ) {
    const even = 2 * iteration;
    let coefficient =
      (iteration * (b - iteration) * x) / ((aMinusOne + even) * (a + even));
    d = 1 + coefficient * d;
    if (Math.abs(d) < BETA_FRACTION_MIN_VALUE) d = BETA_FRACTION_MIN_VALUE;
    c = 1 + coefficient / c;
    if (Math.abs(c) < BETA_FRACTION_MIN_VALUE) c = BETA_FRACTION_MIN_VALUE;
    d = 1 / d;
    result *= d * c;

    coefficient =
      (-(a + iteration) * (sum + iteration) * x) /
      ((a + even) * (aPlusOne + even));
    d = 1 + coefficient * d;
    if (Math.abs(d) < BETA_FRACTION_MIN_VALUE) d = BETA_FRACTION_MIN_VALUE;
    c = 1 + coefficient / c;
    if (Math.abs(c) < BETA_FRACTION_MIN_VALUE) c = BETA_FRACTION_MIN_VALUE;
    d = 1 / d;
    const delta = d * c;
    result *= delta;
    if (Math.abs(delta - 1) <= BETA_FRACTION_EPSILON) break;
  }
  return result;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const betaFactor = Math.exp(
    logGamma(a + b) -
      logGamma(a) -
      logGamma(b) +
      a * Math.log(x) +
      b * Math.log1p(-x),
  );
  const switchPoint = (a + 1) / (a + b + 2);
  if (x < switchPoint) return (betaFactor * betaContinuedFraction(a, b, x)) / a;
  return 1 - (betaFactor * betaContinuedFraction(b, a, 1 - x)) / b;
}

function validateConfidenceBoundInputs(
  successes: number,
  trials: number,
  alpha: number,
): void {
  if (
    !Number.isInteger(successes) ||
    !Number.isInteger(trials) ||
    trials < 1 ||
    successes < 0 ||
    successes > trials ||
    !(alpha > 0 && alpha < 1)
  )
    throw new RangeError("Invalid binomial confidence-bound inputs.");
}

function invertRegularizedBetaLowerTail(
  successes: number,
  trials: number,
  alpha: number,
): number {
  let lower = 0;
  let upper = successes / trials;
  for (let iteration = 0; iteration < BETA_INVERSE_ITERATIONS; iteration += 1) {
    const midpoint = (lower + upper) / 2;
    const cdf = regularizedIncompleteBeta(
      midpoint,
      successes,
      trials - successes + 1,
    );
    if (cdf < alpha) lower = midpoint;
    else upper = midpoint;
  }
  return (lower + upper) / 2;
}

/** Exact one-sided Clopper-Pearson lower confidence bound (95% by default). */
export function clopperPearsonLowerBound(
  successes: number,
  trials: number,
  alpha = ONE_SIDED_ALPHA,
): number {
  validateConfidenceBoundInputs(successes, trials, alpha);
  if (successes === 0) return 0;
  if (successes === trials) return alpha ** (1 / trials);
  return invertRegularizedBetaLowerTail(successes, trials, alpha);
}
