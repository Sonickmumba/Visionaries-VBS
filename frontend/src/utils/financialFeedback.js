export const financialMessages = {
  network: "Connection lost. Check your internet connection and try again.",
  failed: "Your changes could not be saved.",
  expired: "Your session has expired. Please sign in again.",
  calculation: "Financial information could not be loaded.",
  validation: "Review the highlighted issues before closing this month.",
  processing: "Processing your transaction. Please wait.",
  posted: "Payment recorded successfully.",
  recovery: "If eligible, your account will receive recovery instructions.",
  accepted: "Request accepted. Awaiting confirmation.",
  pending: "Pending review",
  rejected: "Approval rejected.",
  unknown: "Confirmation unavailable. Check the transaction history before submitting again.",
};

export function financialError(error, fallback = "failed") {
  if (error?.status === 401) return "expired";
  if (error?.reviewId) return "pending";
  if (error?.status === 202) return "accepted";
  if (error?.status === 403) return "rejected";
  if (!error?.status || error.status >= 500) return fallback === "calculation" ? "calculation" : "unknown";
  return fallback;
}
