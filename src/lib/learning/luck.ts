/** Display only. Acklam's inverse normal approximation, evaluated from the
 * smaller tail so a tiny alpha/trials isn't lost when subtracted from 1. */
export function deflatedBar(trials: number, alpha = 0.05): number {
  if (!Number.isSafeInteger(trials) || trials < 1 || !(alpha > 0 && alpha < 1)) {
    throw new RangeError("Expected a positive trial count and 0 < alpha < 1");
  }
  const p = alpha / trials;
  const poly = (x: number, ...coefficients: number[]) => coefficients.reduce((v, c) => v * x + c);
  const tail = Math.min(p, 1 - p);
  let z: number;
  if (tail < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(tail));
    z = -poly(q, -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783)
      / poly(q, 0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416, 1);
    if (p > 0.5) z = -z;
  } else {
    const q = 0.5 - p;
    const r = q * q;
    z = q * poly(r, -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239)
      / poly(r, -54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572, 1);
  }
  return trials === 1 ? Math.max(1.645, z) : z;
}

export function luckCheck(t: number, trials: number) {
  const bar = deflatedBar(trials);
  return { bar, cleared: t >= bar };
}
