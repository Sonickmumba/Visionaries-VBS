// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { MemberDeclarationPage } from "../pages/member/MemberDeclarationPage.jsx";

import { DeclarationScreensPage, comparePayment } from "../pages/admin/DeclarationScreensPage.jsx";

const node = document.createElement("div");
let root;
const button = label => [...node.querySelectorAll("button")].find(el => el.textContent === label);
const click = label => act(async () => button(label).click());
const posts = api => api.mock.calls.filter(([, options]) => options?.method === "POST");

async function mount(withProof) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.append(node);
  root = createRoot(node);
  const memberApi = vi.fn(async path => {
    if (path.endsWith("/attachments")) return { data: withProof ? [
      { status: "UPLOADED", attachment_type: "SAVINGS_PAYMENT_PROOF", original_filename: "receipt.pdf" },
    ] : [] };
    if (path === "/auth/me") return { cycleMemberships: [] };
    return { data: { id: "d" } };
  });
  const initialData = {
    activeMembership: { id: "member", cycle_id: "cycle", cycle_name: "Test cycle" },
    selectedMonth: { id: "m", month_number: 4, status: "OPEN" },
    declarations: [{ id: "d", cycle_month_id: "m", status: "DRAFT", savings_amount: "5000.50",
      other_obligation_amount: "50", loan_request_amount: "20000", loan_top_up_amount: "500" }],
  };
  await act(async () => root.render(<MemberDeclarationPage initialData={initialData} memberApi={memberApi} />));
  return memberApi;
}

afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.unstubAllGlobals();
});

it("reviews without posting and separates borrowing from payments before confirmation", async () => {
  const api = await mount(true);
  await click("Review declaration");
  const review = node.querySelector('[role="dialog"]').textContent;
  expect(review).toContain("Total paymentK5,050.50");
  expect(review).toContain("K20,000.00");
  expect(review).toContain("K500.00");
  expect(review).toContain("receipt.pdf");
  await click("Edit");
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  await click("Review declaration");
  expect(posts(api)).toHaveLength(0);
  await click("Confirm and submit");
  expect(posts(api)).toHaveLength(1);
  expect(posts(api)[0][1].body).toMatchObject({ cycleMonthId: "m", savingsAmount: 5000.5,
    loanRequestAmount: 20000, loanTopUpAmount: 500, otherObligationAmount: 50, saveAsDraft: false });
});

it("prevents submission without proof while allowing drafts", async () => {
  const api = await mount(false);
  await click("Review declaration");
  expect(button("Confirm and submit").disabled).toBe(true);
  expect(posts(api)).toHaveLength(0);
  await click("Save draft and exit");
  expect(posts(api)).toHaveLength(1);
  expect(posts(api)[0][1].body.saveAsDraft).toBe(true);
});

it.each([0, 1, 2, 3])("recovers interrupted proof %i without duplicating a declaration or earlier uploads", async failed => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("requestAnimationFrame", callback => callback());
  vi.stubGlobal("URL", {createObjectURL: () => "blob:preview", revokeObjectURL: vi.fn()});
  document.body.append(node);
  root = createRoot(node);
  const initialData = {
    activeMembership:{id:"member",cycle_id:"cycle",cycle_name:"Test cycle"},
    selectedMonth:{id:"m",month_number:4,status:"OPEN"},
    declarations:[{id:"d",cycle_month_id:"m",status:"DRAFT",savings_amount:5000,
      principal_repayment_amount:2000,loan_interest_repayment_amount:3000,common_interest_payment_amount:500,
      other_obligation_amount:50,loan_request_amount:20000}],
  };
  let acknowledged = 0;
  let interrupted = false;
  const upload = vi.fn(async () => ({ok:true,json:async()=>({public_id:"asset-" + acknowledged})}));
  vi.stubGlobal("fetch",upload);
  const api = vi.fn(async (path, options) => {
    if (path === "/auth/me") return {cycleMemberships:[]};
    if (!options) return {data:[]};
    if (path === "/declarations") return {data:{id:"d"}};
    if (path.endsWith("upload-signature")) return {data:{params:{},uploadUrl:"test",publicId:"asset-" + acknowledged}};
    if (path === "/declarations/d/attachments") {
      if (failed === acknowledged && !interrupted) {
        interrupted = true;
        throw Error("Acknowledgement lost");
      }
      acknowledged++;
      return {data:{id:acknowledged}};
    }
    throw Error("Unexpected path " + path);
  });
  await act(async () => root.render(<MemberDeclarationPage initialData={initialData} memberApi={api}/>));
  await click("Continue to proof");
  const inputs = node.querySelectorAll('input[type="file"]');
  expect(inputs).toHaveLength(4);
  for (const [index, input] of inputs.entries()) {
    Object.defineProperty(input,"files",{value:[new File(["test"],index+".pdf",{type:"application/pdf"})]});
    await act(async () => input.dispatchEvent(new Event("change",{bubbles:true})));
  }
  await click("Review declaration");
  const dialog = node.querySelector('[role="dialog"]');
  expect(dialog.textContent).toContain("Total paymentK10,550.00");
  expect(dialog.textContent).toContain("New loan requestK20,000.00");
  expect(posts(api)).toHaveLength(0);
  await click("Confirm and submit");
  expect(node.textContent).toContain(failed+" of 4 proofs confirmed");
  expect(node.textContent).not.toContain("All selected proofs confirmed");
  expect(button("Review declaration").disabled).toBe(true);
  await click("Retry remaining proofs");
  expect(posts(api).filter(([path])=>path==="/declarations")).toHaveLength(1);
  expect(upload).toHaveBeenCalledTimes(4);
  expect(acknowledged).toBe(4);
  expect(node.textContent).toContain("All selected proofs confirmed");
});


it.each([["10550","Matches"],["10549.95","Short by K0.05"],["10750","Excess of K200.00"],["","Unknown"],[null,"Unknown"]])("compares a manually verified payment %s", (actual, expected) => {
  expect(comparePayment(10550,actual)).toBe(expected);
});

it("distinguishes six recorded statuses and one missing member without inventing rejection", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  document.body.append(node);
  root = createRoot(node);
  const month = {id:"m", month_number:4, expected_members:7,status:"LOCKED"};
  const declarations = ["DRAFT","SUBMITTED","LATE","APPROVED","MISSED","CANCELLED"]
    .map(status => ({id:status,status,first_name:"Member"+status,savings_amount:5000}));
  const queue = {cycleMonth:month,declarations,missed:[{cycle_member_id:"missing",first_name:"Absent"}]};
  const api = vi.fn(async path => path.endsWith("attachments") ? {data:[]} : {data:{...declarations[2],cycle_month_status:"LOCKED"}});
  await act(async () => root.render(<DeclarationScreensPage initialCycles={[{id:"c"}]} declarationApi={api}
    initialCycleDetail={{months:[month],members:[]}} initialQueue={queue}/>));
  expect(node.textContent).toContain("2 pending review");
  expect(button("Create Declaration").disabled).toBe(true);
  expect(button("Rejected")).toBeUndefined();
  for (const [label,status] of [["Pending","SUBMITTED"],["Approved","APPROVED"],["Drafts","DRAFT"],["Cancelled","CANCELLED"],["Assessed misses","MISSED"],["Missing",null],["Late","LATE"]]) {
    await click(label);
    expect(node.textContent).toContain(status ? "Member"+status : "Absent");
    if (label !== "Missing") expect(node.textContent).not.toContain("Absent");
  }
  await click("View Details");
  expect(node.textContent).toContain("No payment proof uploaded");
  expect(node.textContent).toContain("Comparison · Unknown");
  expect(button("Approve Inputs").disabled).toBe(true);
  const input = node.querySelector('[aria-label="Actual payment"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"5000");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  expect(node.textContent).toContain("Comparison · Matches");
  await act(async () => node.querySelector('.reconciliation input[type="checkbox"]').click());
  expect(input.disabled).toBe(true);
  expect(node.textContent).toContain("Comparison · Unknown");
  expect(posts(api)).toHaveLength(0);
});

it.each(["SUBMITTED","LATE"])("attaches a missing file after reopening an unchanged %s declaration", async status => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("requestAnimationFrame",callback=>callback());
  vi.stubGlobal("fetch",vi.fn(async()=>({ok:true,json:async()=>({public_id:"proof"})})));
  document.body.append(node);
  root = createRoot(node);
  const memberApi = vi.fn(async (path,options) => {
    if (path === "/auth/me") return {cycleMemberships:[]};
    if (!options) return {data:[]};
    if (path.endsWith("/upload-signature")) return {data:{params:{},uploadUrl:"test",publicId:"proof"}};
    if (path === "/declarations/d/attachments") return {data:{id:"confirmed"}};
    throw Error("Unexpected write");
  });
  const data = {activeMembership:{id:"a",cycle_id:"c"},selectedMonth:{id:"m",month_number:4,status:"OPEN"},
    declarations:[{id:"d",cycle_month_id:"m",status,savings_amount:5000}]};
  await act(async()=>root.render(<MemberDeclarationPage initialData={data} memberApi={memberApi}/>));
  expect(button("Save Draft").disabled).toBe(true);
  await click("Continue to proof");
  const input = node.querySelector('input[type="file"]');
  Object.defineProperty(input,"files",{value:[new File(["receipt"],"proof.pdf",{type:"application/pdf"})]});
  await act(async()=>input.dispatchEvent(new Event("change",{bubbles:true})));
  await click("Review declaration");
  expect(posts(memberApi)).toHaveLength(0);
  await click("Attach proofs");
  expect(posts(memberApi).map(([path])=>path)).toEqual(["/declarations/d/attachments/upload-signature","/declarations/d/attachments"]);
});

it("keeps locked declarations read-only",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  document.body.append(node);
  root = createRoot(node);
  const api = vi.fn();
  const data = {activeMembership:{id:"a",cycle_id:"c"},selectedMonth:{id:"m",month_number:1,status:"LOCKED"}};
  await act(async()=>root.render(<MemberDeclarationPage initialData={data} memberApi={api}/>));
  expect(button("Review declaration").disabled).toBe(true);
  expect(button("Save Draft").disabled).toBe(true);
  expect(node.querySelector('[aria-label="Savings amount"]').disabled).toBe(true);
  expect(api).not.toHaveBeenCalled();
});
