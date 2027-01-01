import { describe, expect, it } from "vitest";
import { penaltyAmount, penaltyPayment, applyPenaltyPayment, remainingPenalty } from "../src/services/penaltyAmounts.js";

describe("penalty settlement in ngwee", () => {
  it.each([
    ["50.00", "49.99", 0.01],
    ["0.30", "0.10", 0.20],
    ["200.00", "199.98", 0.02],
    ["999999999999.99", "999999999999.98", 0.01],
  ])("settles %s after %s with %s", (amount_assessed, amount_paid, payment) => {
    const row = { amount_assessed, amount_paid };
    expect(remainingPenalty(row).eq(payment)).toBe(true);
    expect(applyPenaltyPayment(row, payment)).toEqual({ paid: amount_assessed, status: "PAID" });
  });

  it("preserves partial status and rejects one ngwee too much", () => {
    const row = { amount_assessed: "50.00", amount_paid: "49.97" };
    expect(applyPenaltyPayment(row, 0.02)).toEqual({paid:"49.99",status:"PARTIALLY_PAID"});
    expect(() => applyPenaltyPayment(row, 0.04)).toThrow("K0.03");
  });

  it("preserves optional zero settings while bounding payment precision", () => {
    expect(penaltyAmount.parse(0)).toBe(0);
    for (const value of [0, -1, 0.001, 10.005, 1e12, Infinity, NaN, null, "50"]) {
      expect(penaltyPayment.safeParse(value).success).toBe(false);
    }
    for (const value of [0.01, 0.29, 50, 999999999999.99]) {
      expect(penaltyPayment.parse(value)).toBe(value);
    }
  });
});
