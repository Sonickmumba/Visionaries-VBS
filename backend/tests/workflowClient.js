// Keep workflow fixtures focused on domain SQL. The PostgreSQL suite exercises
// the actual lock, persistence and replay behavior using independent sessions.
export function workflowClient(query) {
  return {
    query(sql, params) {
      if (sql.includes("pg_advisory_xact_lock") || sql.includes("INSERT INTO idempotency_keys")) return { rows: [] };
      if (sql.includes("FROM idempotency_keys") && params[2] === "workflow-test") return { rows: [] };
      if (sql.includes("SELECT status FROM cycle_months") && sql.includes("FOR UPDATE")) {
        return { rows: [{ status: "OPEN" }] };
      }
      return query(sql, params);
    },
  };
}
