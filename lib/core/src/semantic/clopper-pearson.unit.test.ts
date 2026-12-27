import { describe, expect, it } from "vitest";
import { clopperPearsonLowerBound } from "./clopper-pearson.js";

describe("clopperPearsonLowerBound()", () => {
  it("[happy] [invalid-input] [error-handling] computes exact one-sided Clopper-Pearson lower bounds", () => {
    expect(clopperPearsonLowerBound(0, 5)).toBe(0);
    expect(clopperPearsonLowerBound(5, 5)).toBeCloseTo(0.5492802717, 8);
    expect(clopperPearsonLowerBound(1, 1)).toBeCloseTo(0.05, 8);
    expect(clopperPearsonLowerBound(1, 2)).toBeCloseTo(0.0253205655, 8);
    expect(() => clopperPearsonLowerBound(2, 1)).toThrowError(
      new RangeError("Invalid binomial confidence-bound inputs."),
    );
  });
});
