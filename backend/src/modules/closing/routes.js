import { decimal } from "../../services/precision.js";
import { executeClosing, notifyClosing } from "../../services/executeClosing.js";
import { drainClosings, enqueueClosing, readClosingJob } from "../../services/closingJobs.js";
import { financialWrite } from "../../services/idempotencyService.js";
import express from "express";
import { z } from "zod";
import { query } from "../../db/pool.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { requireConsistentCycleReferences } from "../../middleware/domainGuards.js";
import { validate } from "../../middleware/validate.js";
import {
  calculateMemberMonthlyClosing,
  closingBalances,
} from "../../services/monthlyClosingService.js";

export const closingRouter = express.Router();
closingRouter.use(requireAuth, requireRole("ADMIN"));

closingRouter.get("/preview", async (req, res, next) => {
  try {
    const cycleId = req.query.cycleId;
    let cycleMonthId = req.query.cycleMonthId;

    const cycleResult = await query(
      "SELECT * FROM cycles WHERE id = COALESCE($1::uuid, id) AND status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1",
      [cycleId || null]
    );
    const cycle = cycleResult.rows[0];
    if (!cycle) return res.json({ data: null });

    if (!cycleMonthId) {
      const monthResult = await query(
        `SELECT id FROM cycle_months
         WHERE cycle_id = $1
         ORDER BY
           CASE status
             WHEN 'DECLARATION_PERIOD' THEN 1
             WHEN 'OPEN' THEN 2
             ELSE 3
           END,
           month_number
         LIMIT 1`,
        [cycle.id]
      );
      cycleMonthId = monthResult.rows[0]?.id;
    }

    if (!cycleMonthId) return res.json({ data: { cycle, cycleMonth: null, members: [], totals: {} } });

    const cycleMonth = (await query("SELECT * FROM cycle_months WHERE id = $1", [cycleMonthId])).rows[0];
    const penaltyType = (await query("SELECT * FROM penalty_types WHERE cycle_id = $1 AND code = 'FAILURE_TO_DECLARE' LIMIT 1", [cycle.id])).rows[0];
    const activeMembers = await query(
      `SELECT cm.id AS cycle_member_id, m.first_name, m.last_name, m.member_code, d.status AS declaration_status
       FROM cycle_members cm
       JOIN members m ON m.id = cm.member_id
       LEFT JOIN declarations d ON d.cycle_member_id=cm.id AND d.cycle_month_id=$2
       WHERE cm.cycle_id = $1 AND cm.status = 'ACTIVE'
       ORDER BY m.first_name, m.last_name`,
      [cycle.id,cycleMonthId]
    );

    const balances = await closingBalances(query, {cycleId: cycle.id,cycleMonthId});
    const members = [];
    for (const { declaration_status, ...member } of activeMembers.rows) {
      const { previous, current } = balances(member.cycle_member_id);
      const calculation = calculateMemberMonthlyClosing({
        cycle,
        declarationStatus: declaration_status || "MISSED",
        previous,
        current,
      });

      members.push({
        ...member,
        declarationStatus: calculation.declarationStatus,
        exact: calculation.exact,
        savingsDeposit: calculation.savingsDeposit,
        savingsInterest: calculation.savingsInterest,
        loanBroughtForward: calculation.loanBroughtForward,
        newLoanAmount: calculation.newLoanAmount,
        topUpAmount: calculation.topUpAmount,
        convertedPenaltyLoanAmount: calculation.convertedPenaltyLoanAmount,
        loanInterest: calculation.loanInterestAssessed,
        principalRepaid: calculation.principalRepaid,
        interestRepaid: calculation.interestRepaid,
        loanCarriedForward: calculation.loanCarriedForward,
        cumulativeBorrowed: calculation.cumulativeBorrowedAmount,
        borrowingStatus: calculation.borrowingStatus,
        borrowingShortfall: calculation.borrowingShortfall,
        penaltyAmount: declaration_status ? current.penaltiesAssessed : Number(penaltyType?.amount || 0),
      });
    }

    const totals = members.reduce((acc, member) => ({
      declared: acc.declared + (member.declarationStatus === "MISSED" ? 0 : 1),
      missed: acc.missed + (member.declarationStatus === "MISSED" ? 1 : 0),
      savingsDeposit: decimal(acc.savingsDeposit).plus(member.savingsDeposit).toNumber(),
      savingsInterest: decimal(acc.savingsInterest).plus(member.savingsInterest).toNumber(),
      loanInterest: decimal(acc.loanInterest).plus(member.loanInterest).toNumber(),
      penalties: decimal(acc.penalties).plus(member.penaltyAmount).toNumber(),
    }), { declared: 0, missed: 0, savingsDeposit: 0, savingsInterest: 0, loanInterest: 0, penalties: 0 });

    const exactTotals = {};
    for (const field of ["savingsInterest", "accumulatedSavings", "loanInterest", "loanBalance"]) {
      exactTotals[field] = members.reduce((sum, member) => sum.plus(member.exact[field]), decimal(0)).toFixed();
    }
    res.json({ data: { cycle, cycleMonth, members, totals, exactTotals } });
  } catch (error) {
    next(error);
  }
});

closingRouter.post("/run", validate(z.object({
  cycleId: z.string().uuid(),
  cycleMonthId: z.string().uuid(),
  lock: z.boolean().default(false),
  allocationMethod: z.enum(["ONLY_NON_BORROWERS_EQUAL", "NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL", "ALL_MEMBERS_EQUAL"])
    .default("NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL"),
})), requireConsistentCycleReferences({ cycleMemberField: null }), async (req, res, next) => {
  try {
    const result = await financialWrite(req, res, async (client) => {
      if (req.headers.prefer === "respond-async") return enqueueClosing(client, req);
      return executeClosing(client, req);
    });
    if (result.jobId) {
      res.status(202).json(result);
      if (process.env.NODE_ENV !== "test") setImmediate(drainClosings);
      return;
    }
    if (!res.getHeader("Idempotency-Replayed")) notifyClosing(req, result);
    res.status(201).json({ data: result });
  } catch (error) {
    next(error);
  }
});

closingRouter.get("/jobs/:id", async (req, res, next) => {
  try {
    const job = await readClosingJob(z.string().uuid().parse(req.params.id),req.user.id);
    if (!job) return res.status(404).json({ error: "Closing job unavailable" });
    res.set("Cache-Control", "no-store").json(job);
  } catch (error) { next(error); }
});
