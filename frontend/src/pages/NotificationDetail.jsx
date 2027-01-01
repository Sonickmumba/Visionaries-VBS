import { ReadFailure } from "../contexts/NotificationDestination.jsx";
import React, { useEffect, useState } from "react";
import { Alert, Button, Modal, Skeleton } from "../components/ui/index.jsx";
import { money } from "../utils/money.js";

const amounts = {
  amount:"Amount", savings_amount:"Savings", loan_request_amount:"Loan request",
  loan_top_up_amount:"Top-up", principal_repayment_amount:"Principal repayment",
  loan_interest_repayment_amount:"Interest repayment", common_interest_payment_amount:"Common interest payment",
  other_obligation_amount:"Other obligations", requested_amount:"Requested", approved_amount:"Approved",
  principal_amount:"Principal", interest_amount:"Interest", amount_assessed:"Assessed", amount_paid:"Paid",
  outstanding_amount:"Currently outstanding", waived_amount:"Waived", converted_amount:"Converted to loan",
  unborrowed_money:"Unborrowed money", common_interest_pool:"Common interest pool",
  total_net_shareout:"Net share-out", total_group_surplus:"Group surplus",
};
const references = {
  id:"Record reference", reversed_transaction_id:"Original ledger entry", reversal_id:"Reversal",
  principal_reversal_id:"Principal reversal", interest_reversal_id:"Interest reversal",
};
const label = value => value?.replaceAll("_"," ").toLowerCase();

export function NotificationDetail({ event, api, onBack, onRelated, onLoaded, saving, readFailed, onRetryRead }) {
  const [attempt, retry] = useState(0);
  const [state, setState] = useState({});
  const loaded = React.useRef(onLoaded);
  loaded.current = onLoaded;
  useEffect(() => {
    const controller = new AbortController();
    api("/notifications/" + encodeURIComponent(event.id) + "/detail", {signal:controller.signal})
      .then(({data}) => {
        if (controller.signal.aborted) return;
        if (!data || data.id !== event.sourceId) return setState({missing:true});
        setState({data});

      })
      .catch(error => {
        if (!controller.signal.aborted) setState(error.status === 404 ? {missing:true} : {failed:true});
      });
    return () => controller.abort();
  }, [event.id, event.sourceId, api, attempt]);

  const {data, missing, failed} = state;
  useEffect(() => {
    if (data) loaded.current();
  }, [data]);
  return <Modal open title={event.title} onClose={onBack} footer={<>
    <Button variant="secondary" onClick={onBack}>Back to notifications</Button>
    {data && onRelated && <Button disabled={saving || readFailed} onClick={onRelated}>Open related page</Button>}
  </>}>
    {readFailed && <ReadFailure onRetry={onRetryRead} />}
    <p className="mb-3">{event.message}</p>
    {failed ? <><Alert title="Could not load this record" tone="danger">Check your connection and try again.</Alert>
      <Button onClick={() => { setState({}); retry(n => n+1); }}>Try again</Button></>
    : missing ? <Alert title="Record unavailable" tone="warning">The original record is missing or no longer accessible.</Alert>
    : !data ? <Skeleton label="Loading record" lines={4} /> : <>
      <p className="mb-2 font-bold">{data.cycle_name}{data.month_number != null && " · Month " + data.month_number}</p>
      <dl className="financial-breakdown">
        {data.first_name && <div><dt>Member</dt><dd>{data.first_name} {data.last_name}</dd></div>}
        <div><dt>Current status</dt><dd className="capitalize">{label(data.status)}</dd></div>
        {data.assessment_month != null && <div><dt>Assessment month</dt><dd>Month {data.assessment_month}</dd></div>}
        {data.penalty_status && <div><dt>Penalty status</dt><dd className="capitalize">{label(data.penalty_status)}</dd></div>}
        {data.category_name && <div><dt>Category</dt><dd>{data.category_name}</dd></div>}
        {Object.entries({contribution_type:"Contribution",transaction_type:"Transaction",original_type:"Original transaction",penalty_type:"Penalty",origin_type:"Origin",
          allocation_method:"Allocation method",run_number:"Run",eligible_member_count:"Eligible members"})
          .map(([key,name]) => data[key] != null && <div key={key}><dt>{name}</dt>
            <dd className="capitalize">{label(String(data[key]))}</dd></div>)}
        {Object.entries(amounts).map(([key,name]) => data[key] != null && (!(key === "waived_amount" || key === "converted_amount") || Number(data[key]) > 0) &&
          <div key={key}><dt>{key === "amount" && data.penalty_status ? "Transaction amount" : name}</dt><dd>{money(data[key])}</dd></div>)}
      </dl>
      {Object.entries(references).map(([key,name]) => data[key] &&
        <p key={key} className="mt-3 text-sm">{name}<br/><code className="break-all">{data[key]}</code></p>)}
    </>}
  </Modal>;
}
