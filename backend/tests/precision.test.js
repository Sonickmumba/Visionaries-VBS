import { describe, expect, it } from "vitest";
import { accrue, decimal, rounded } from "../src/services/precision.js";
import { allocateCommonInterest, money } from "../src/services/finance.js";
import { calculateMemberMonthlyClosing, emptyClosingSums } from "../src/services/monthlyClosingService.js";
import { calculateSurplusMonth } from "../src/services/shareoutService.js";

const cycle = { savings_interest_rate: "0.15", loan_interest_rate: "0.15" };

describe("decimal calculation and ngwee settlement", () => {
  it.each([
    ["HALF_UP", 1.01], ["HALF_EVEN", 1], ["DOWN", 1], ["UP", 1.01],
  ])("uses %s at decimal ties", (mode, result) => {
    expect(money("1.005", { mode })).toBe(result);
    expect(money("-1.005", { mode })).toBe(-result);
  });

  it("preserves database strings through large and fractional products", () => {
    expect(accrue("999999999999.999999999999999999", "0.15").closing)
      .toBe("1149999999999.999999999999999999");
    expect(() => decimal(Infinity)).toThrow();
  });

  it("compounds across twelve closes without rounding each opening to currency", () => {
    const previous = { ...emptyClosingSums(), savingsDeposit: 1000, newLoan: 1000 };
    for (let month = 1; month <= 12; month++) {
      const row = calculateMemberMonthlyClosing({ cycle, previous });
      // Independent integer ratio: 1.15 = 115 / 100.
      const scaled = 1000n * 115n ** BigInt(month);
      const expected = decimal(scaled.toString()).div(10n ** BigInt(2 * month)).toFixed();
      expect(row.exact.accumulatedSavings).toBe(rounded(expected, { scale: 18 }).toFixed());
      expect(row.exact.loanBalance).toBe(row.exact.accumulatedSavings);
      previous.savingsInterest = money(decimal(previous.savingsInterest).plus(row.savingsInterest));
      previous.loanInterestAssessed = previous.savingsInterest;
      previous.savingsResidual = decimal(expected).minus(1000).minus(previous.savingsInterest).toFixed();
      previous.loanResidual = previous.savingsResidual;
      expect(row.accumulatedSavingsCarriedForward).toBe(money(expected));
    }
  });

  it("keeps sub-ngwee interest until it can post and handles partial repayments", () => {
    expect(accrue("0.01", "0.15")).toMatchObject({ interest: "0.0015", posting: 0 });
    expect(accrue("0.034", "0.15", { scale: 4 }).posting).toBe(0.01);
    const row = calculateMemberMonthlyClosing({
      cycle, previous: { ...emptyClosingSums(), newLoan: 101, loanResidual: "-0.003" },
      current: { ...emptyClosingSums(), principalRepaid: 20, interestRepaid: 1 },
    });
    expect(row.exact.loanInterest).toBe("11.99955");
    expect(row.exact.loanBalance).toBe("91.99655");
  });

  it("keeps the existing allocation residual on the last member", () => {
    const { allocations } = allocateCommonInterest({
      members: [{}, {}, {}], method: "ALL_MEMBERS_EQUAL", unborrowedMoney: 100, rate: "0.15",
    });
    expect(allocations[0].exactAssignedBase).toBe("33.333333333333333333");
    expect(allocations.map(a => a.assignedBase)).toEqual([33.33, 33.33, 33.34]);
    expect(allocations.map(a => a.charge)).toEqual([5, 5, 5]);
  });

  it("carries the group surplus before settlement rounding", () => {
    const first = calculateSurplusMonth({ membershipCollected: "10.10", interestRate: "0.15" });
    const next = calculateSurplusMonth({ openingBalance: first.exactClosing, interestRate: "0.15" });
    expect(next.exactClosing).toBe("13.35725");
  });
});
