import { describe, expect, it } from "vitest";
import { calculateSurplusMonth } from "../src/services/shareoutService.js";

describe("shareout service", () => {
  it("compounds social fund, membership, and penalties into the group surplus fund", () => {
    const monthOne = calculateSurplusMonth({
      openingBalance: 0,
      socialFundCollected: 4800,
      membershipCollected: 1600,
      penaltiesCollected: 300,
      interestRate: 0.15,
      roundingPolicy: { scale: 2, mode: "HALF_UP" },
    });
    expect(monthOne).toMatchObject({
      openingBalance: 0,
      socialFundCollected: 4800,
      membershipCollected: 1600,
      penaltiesCollected: 300,
      interestEarned: 1005,
      closingBalance: 7705,
    });

    const monthTwo = calculateSurplusMonth({
      openingBalance: monthOne.closingBalance,
      socialFundCollected: 0,
      membershipCollected: 0,
      penaltiesCollected: 200,
      interestRate: 0.15,
      roundingPolicy: { scale: 2, mode: "HALF_UP" },
    });
    expect(monthTwo).toMatchObject({
      openingBalance: 7705,
      penaltiesCollected: 200,
      interestEarned: 1185.75,
      closingBalance: 9090.75,
    });
  });
});

it("deducts fees once before compounding July through October without interim currency rounding", () => {
  let openingBalance = 0;
  const rows = [[0,300],[1350,0],[1400,300],[1150,200]].map(([penaltiesCollected,netPostedExpenses],i) => {
    const row = calculateSurplusMonth({
      openingBalance, membershipCollected:i ? 0 : 2480, socialFundCollected:i ? 0 : 7440,
      penaltiesCollected, netPostedExpenses, interestRate:0.15,
    });
    openingBalance = row.exactClosing;
    return row;
  });
  expect(rows.map(row => Number(row.exactClosing))).toEqual([11063,14274.95,17681.1925,21425.871375]);
  expect(rows[3].closingBalance).toBe(21425.87);
});

it("retains a shortfall without charging negative interest", () => {
  expect(calculateSurplusMonth({openingBalance:100,netPostedExpenses:300,interestRate:0.15}))
    .toMatchObject({interestEarned:0,closingBalance:-200});
});

it("persists net posted expenses in the monthly surplus upsert", async () => {
  const { calculateGroupSurplusSchedule } = await import("../src/services/shareoutService.js");
  const statements = [];
  const db = {
    async query(sql, params = []) {
      statements.push({ sql, params });
      if (sql.includes("SELECT * FROM cycles WHERE id = $1")) {
        return { rows: [{ id: "cycle-1", common_interest_rate: "0.15", rounding_scale: 2, rounding_mode: "HALF_UP" }] };
      }
      if (sql.includes("FROM cycle_months cm") && sql.includes("monthly_closing_run_id")) {
        return { rows: [{ id: "month-1", cycle_id: "cycle-1", month_number: 1, monthly_closing_run_id: null }] };
      }
      if (sql.includes("AS net_posted_expenses")) {
        return { rows: [{ cycle_month_id: "month-1", social_fund_collected: "7440", membership_collected: "2480", penalties_collected: "300", net_posted_expenses: "300" }] };
      }
      if (sql.includes("FROM cycle_shareouts")) {
        return { rows: [] };
      }
      if (sql.includes("pg_advisory_xact_lock") || sql.includes("INSERT INTO group_surplus_months")) {
        return { rows: [{ id: "persisted" }] };
      }
      throw new Error("Unexpected SQL: " + sql);
    },
  };

  await calculateGroupSurplusSchedule(db, { cycleId: "cycle-1", persist: true });

  const upsert = statements.find(({ sql }) => sql.includes("INSERT INTO group_surplus_months"));
  expect(upsert.sql).toContain("net_posted_expenses");
  expect(upsert.sql).toContain("net_posted_expenses = EXCLUDED.net_posted_expenses");
  expect(upsert.params).toEqual(expect.arrayContaining([300, 11408]));
});
