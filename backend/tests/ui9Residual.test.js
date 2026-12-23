import { it, expect } from "vitest";
import { allocateCommonInterest } from "../src/services/finance.js";
import { buildShareoutPreview } from "../src/services/shareoutService.js";
import { decimal } from "../src/services/precision.js";

// Characterization only. A negative allocation fails financial acceptance even
// when these regression tests reproduce the existing result successfully.
it.each([[30,1.20,-0.11],[500,320,-1.90]])("records the negative residual across %i allocations", (count,base,last) => {
  const members = Array.from({length:count}, (_,i) => ({cycle_member_id:i,status:"NEVER_BORROWED",shortfall:20000}));
  const { allocations, commonInterestPool } = allocateCommonInterest({members,unborrowedMoney:base,rate:0.15,method:"ALL_MEMBERS_EQUAL"});
  const sum = field => allocations.reduce((total,row) => total.plus(row[field]),decimal(0)).toNumber();
  expect(sum("assignedBase")).toBe(base);
  expect(sum("charge")).toBe(commonInterestPool);
  expect(allocations.at(-1).charge).toBe(last);
});

it("checks the independent share-out residual without persisting a draft", async () => {
  const db = async sql => {
    if (sql.startsWith("SELECT * FROM cycles")) return {rows:[{id:"c",common_interest_rate:0}]};
    if (sql.includes("SELECT cm.*")) return {rows:[{id:"m",month_number:1}]};
    if (sql.includes("GROUP BY lt.cycle_month_id")) return {rows:[{cycle_month_id:"m",social_fund_collected:"0.18"}]};
    if (sql.includes("WITH latest_snapshots")) return {rows:Array.from({length:30},(_,i) => ({cycle_member_id:i,accumulated_savings:0,outstanding_loan_balance:0}))};
    if (sql.includes("COUNT(")) return {rows:[{count:0,total_months:1,unlocked_months:0}]};
    throw Error("Unexpected query " + sql.slice(0,60));
  };
  const { members } = await buildShareoutPreview(db,{cycleId:"c",persist:false});
  expect(members.at(-1).groupSurplusShare).toBe(-0.11);
  expect(members.reduce((total,row) => total.plus(row.groupSurplusShare),decimal(0)).toNumber()).toBe(0.18);
});
