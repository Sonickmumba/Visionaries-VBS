import { lockInterestCycle } from "./interestGuard.js";
import { conflict, notFound } from "../utils/httpError.js";
import { audit } from "./auditService.js";

export function effectivePeriod(periods = [], id) {
  if (!periods.length && !id) return null; // Draft before month generation
  const period = periods.find(p => p.available && (!id || p.id === id));
  if (!period) throw conflict("Choose an available month after protected periods and prior participation changes.");
  return period;
}

export async function recordTransition(client, row, previous, period, reason, actor) {
  await client.query(
    `INSERT INTO cycle_participation_events
      (cycle_member_id,from_month,previous_status,status,reason,changed_by)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [row.id,period?.month_number ?? 1,previous,row.status,reason,actor]);
}

export async function enrollParticipant(client, req, cycleId) {
  const { memberId, effectiveMonthId } = req.body;
  await lockInterestCycle(client,cycleId);
  const cycle = (await client.query(
    `SELECT id FROM cycles WHERE id=$1 AND status IN ('DRAFT','ACTIVE') FOR SHARE`, [cycleId])).rows[0];
  if (!cycle) throw notFound("Cycle not found");
  const member = (await client.query(
    "SELECT id,participation_months($2) AS periods FROM members WHERE id=$1 AND is_active FOR UPDATE",
    [memberId,cycleId])).rows[0];
  if (!member) throw notFound("Select an active member to enroll.");
  const before = (await client.query(
    "SELECT * FROM cycle_members WHERE cycle_id = $1 AND member_id = $2",
    [cycleId,memberId])).rows[0];
  if (before) {
    if (before.status !== "ACTIVE" || before.exit_pending_from || effectiveMonthId)
      throw conflict("Enrolment already exists. Review participation under member access.");
    return before;
  }
  const period = effectivePeriod(member.periods,effectiveMonthId);
  const { rows: [row] } = await client.query(
    `INSERT INTO cycle_members (cycle_id,member_id,status)
     VALUES ($1,$2,'ACTIVE') ON CONFLICT (cycle_id,member_id) DO NOTHING RETURNING *`,
    [cycleId,memberId]);
  if (!row) throw conflict("Enrolment changed. Refresh and review participation.");
  const reason = "Member enrolled into cycle";
  if (period) await recordTransition(client,row,"INACTIVE",period,reason,req.user.id);
  await audit(client,{actorUserId:req.user.id,action:"CREATE",entityTable:"cycle_members",
    entityId:row.id,beforeData:null,afterData:{...row,from_month:period?.month_number ?? 1},reason,req});
  return row;
}
