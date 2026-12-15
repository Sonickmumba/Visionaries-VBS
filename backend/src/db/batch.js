// Only caller-owned SQL fragments are accepted. Bind all row values separately.
// Bound each statement well below PostgreSQL's parameter count limit.
export async function insertRows(client, insert, rows, suffix = "") {
  const saved = [];
  for (let i = 0; i < rows.length; i += 250) {
    const chunk = rows.slice(i, i + 250);
    let parameter = 0;
    const tuples = chunk.map(row => "(" + row.map(() => "$" + ++parameter).join(",") + ")");
    const result = await client.query(`${insert} VALUES ${tuples.join(",")} ${suffix}`, chunk.flat());
    saved.push(...result.rows);
  }
  return saved;
}
