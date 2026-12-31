import { it, expect } from "vitest";
import { allocateCommonInterest } from "../src/services/finance.js";
import { buildShareoutPreview } from "../src/services/shareoutService.js";
import { decimal } from "../src/services/precision.js";

it.each([[30,1.20],[500,320],[30,0.18],[30,295276.25]])("splits the pool evenly across %i allocations", (count,base) => {
  const members = Array.from({length:count}, (_,i) => ({cycle_member_id:i,status:"NEVER_BORROWED",shortfall:20000}));
  const { allocations, commonInterestPool } = allocateCommonInterest({members,unborrowedMoney:base,rate:0.15,method:"ALL_MEMBERS_EQUAL"});
  const sum = field => allocations.reduce((total,row) => total.plus(row[field]),decimal(0)).toNumber();
  expect(sum("assignedBase")).toBe(base);
  expect(sum("charge")).toBe(commonInterestPool);
  for (const field of ["charge","assignedBase"]) {
    const units = allocations.map(row => Math.round(row[field]*100));
    expect(Math.min(...units)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...units)-Math.min(...units)).toBeLessThanOrEqual(1);
  }
});

it("checks the independent share-out residual without persisting a draft", async () => {
  const db = async sql => {
    if (sql.startsWith("SELECT * FROM cycles")) return {rows:[{id:"c",common_interest_rate:0}]};
    if (sql.includes("SELECT cm.*")) return {rows:[{id:"m",month_number:1}]};
    if (sql.includes("GROUP BY lt.cycle_month_id")) return {rows:[{cycle_month_id:"m",social_fund_collected:"0.18"}]};
    if (sql.includes("WITH latest_snapshots")) return {rows:Array.from({length:30},(_,i) => ({cycle_member_id:i,cycle_member_status:"ACTIVE",membership_active:true,accumulated_savings:0,outstanding_loan_balance:0}))};
    if (sql.includes("COUNT(")) return {rows:[{count:0,total_months:1,unlocked_months:0}]};
    throw Error("Unexpected query " + sql.slice(0,60));
  };
  const { members } = await buildShareoutPreview(db,{cycleId:"c",persist:false});
  expect(members.filter(m => m.groupSurplusShare === 0.01)).toHaveLength(18);
  expect(members.filter(m => m.groupSurplusShare === 0)).toHaveLength(12);
  expect(members.reduce((total,row) => total.plus(row.groupSurplusShare),decimal(0)).toNumber()).toBe(0.18);
});

it.each([0,1,2])("conserves weighted pools at scale %i with a tiny final shortfall", scale => {
  const members = [100,100,100,100,0.01].map(shortfall => ({shortfall}));
  for (const mode of ["HALF_UP","HALF_EVEN","DOWN","UP"]) {
    const { allocations, commonInterestPool } = allocateCommonInterest({
      members,unborrowedMoney:10,rate:0.15,method:"NON_BORROWERS_AND_BELOW_MINIMUM_PROPORTIONAL",
      roundingPolicy:{scale,mode},
    });
    for (const [field,total] of [["assignedBase",10],["charge",commonInterestPool]]) {
      expect(allocations.every(a => a[field] >= 0)).toBe(true);
      expect(allocations.reduce((sum,a) => sum.plus(a[field]),decimal(0)).eq(total)).toBe(true);
    }
  }
});

it("distributes the December surplus equally down to the ngwee", async () => {
  const { splitPool } = await import("../src/services/allocation.js");
  const amounts = splitPool("32653.96",30,2);
  expect(amounts.filter(v => v === 1088.47)).toHaveLength(16);
  expect(amounts.filter(v => v === 1088.46)).toHaveLength(14);
});
