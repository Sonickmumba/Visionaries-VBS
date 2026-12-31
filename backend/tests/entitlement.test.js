import { expect, it } from "vitest";
import { classifyEntitlements } from "../src/services/shareoutEntitlement.js";

it("keeps the projected order for equal shares and highlights pending exits", () => {
  const roster = ["ACTIVE","INACTIVE","ACTIVE","REMOVED","ACTIVE"].map((cycle_member_status,i) =>
    ({cycle_member_id:i,membership_active:true,cycle_member_status,exit_pending_from:i===2?4:null}));
  const {members,summary} = classifyEntitlements(roster,true);
  expect(members.map(r => r.cycle_member_id)).toEqual([0,2,4]);
  expect(summary).toMatchObject({eligible:3,excluded:2,unresolved:0,pending:1});
  expect(summary.rows.map(r=>r.decision)).toEqual(["ELIGIBLE","EXCLUDED","PENDING","EXCLUDED","ELIGIBLE"]);
});

it.each(["membership_fee","social_fund","savings_principal","savings_interest","accumulated_savings",
  "ledger_loan","signed_loan","unpaid_penalties","common_balance"])("detects excluded %s at full precision", field => {
  const {summary} = classifyEntitlements([{cycle_member_status:"REMOVED",[field]:"0.000000000000000001"}]);
  expect(summary.unresolved).toBe(1);
  expect(summary.rows).toBeUndefined();
});

it("preserves negative credits and separate equal and opposite positions", () => {
  const {summary} = classifyEntitlements([{cycle_member_status:"INACTIVE",accumulated_savings:"100",
    signed_loan:"100",ledger_loan:"-1.15",common_balance:"-0.50"}],true);
  expect(summary.rows[0].balances).toMatchObject({savings:"100",loan:"100",ledgerLoan:"-1.15",common:"-0.5"});
});

it("requires both active statuses, including zero savers and excluding unknown membership", () => {
  const roster = [true,false,undefined].flatMap(membership_active =>
    ["ACTIVE","INACTIVE","REMOVED"].map(cycle_member_status => ({membership_active,cycle_member_status})));
  const {summary,members} = classifyEntitlements(roster,true);
  expect(members).toEqual([roster[0]]);
  expect(summary).toMatchObject({eligible:1,excluded:8,unresolved:0});
});
