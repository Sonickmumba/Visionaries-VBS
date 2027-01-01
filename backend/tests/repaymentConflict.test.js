import {it, expect, vi} from "vitest";
import {repaymentConflict} from "../src/services/repaymentConflict.js";

const rejected = {code:"VB002"};
const attempt = {cycleMemberId:"member", principalAmount:"918", interestAmount:"138"};

it("only reads the affected ledger after a balance rejection", async () => {
  const query = vi.fn().mockResolvedValue({rows:[{outstanding:"1055.70"}]});
  const locked = {code:"VB001"};
  expect(await repaymentConflict(locked, query, attempt)).toBe(locked);
  expect(await repaymentConflict(rejected, query, null)).toBe(rejected);
  expect(query).not.toHaveBeenCalled();
  const error = await repaymentConflict(rejected, query, attempt);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query.mock.calls[0][1]).toEqual(["member"]);
  expect(error.details).toMatchObject({requested:"1056.00",excess:"0.30"});
});

it.each(["1056.00","1200","-1"])("avoids an incorrect excess if the latest balance is %s",async outstanding=>{
  const error=await repaymentConflict(rejected,async()=>({rows:[{outstanding}]}),attempt);
  expect(error.status).toBe(409);
  expect(error.details.excess).toBeUndefined();
});

it("keeps the rejection when the diagnostic query fails",async()=>{
  const error=await repaymentConflict(rejected,async()=>{throw Error("private");},attempt);
  expect(error.status).toBe(409);
  expect(error.message).not.toContain("private");
});
