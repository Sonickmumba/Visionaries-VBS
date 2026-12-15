import { describe, expect, it, vi } from "vitest";
import { requestHash, runIdempotent } from "../src/services/idempotencyService.js";
import { getPagination, paginationMeta } from "../src/utils/pagination.js";

describe("pagination utilities", () => {
  it("normalizes page and limit with a maximum", () => {
    expect(getPagination({ page: "3", limit: "999" }, { defaultLimit: 25, maxLimit: 100 })).toEqual({
      page: 3,
      limit: 100,
      offset: 200,
    });
  });

  it("builds pagination metadata", () => {
    expect(paginationMeta({ page: 2, limit: 10, total: 35 })).toEqual({
      page: 2,
      limit: 10,
      total: 35,
      totalPages: 4,
    });
  });
});

describe("idempotency service", () => {
  it("hashes equivalent object bodies consistently", () => {
    expect(requestHash({ b: 2, a: 1 })).toBe(requestHash({ a: 1, b: 2 }));
  });

  it("replays a stored response for the same key and body", async () => {
    const client = {
      query: vi.fn().mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({
          rows: [{
            response_status: 201,
            response_body: { data: { id: "existing" } },
            request_hash: requestHash({ amount: 100 }),
          }],
        }),
    };

    const result = await runIdempotent(client, {
      user: { id: "user-1" },
      headers: { "idempotency-key": "abc" },
      body: { amount: 100 },
    }, "POST /test", async () => ({ status: 201, body: { data: { id: "new" } } }));

    expect(result).toEqual({
      status: 201,
      body: { data: { id: "existing" } },
      replayed: true,
    });
  });

  it("stores a response for first-time idempotent requests", async () => {
    const client = {
      query: vi.fn().mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] }),
    };

    const result = await runIdempotent(client, {
      user: { id: "user-1" },
      headers: { "idempotency-key": "abc" },
      body: { amount: 100 },
    }, "POST /test", async () => ({ status: 201, body: { data: { id: "new" } } }));

    expect(result.replayed).toBe(false);
    expect(result.body.data.id).toBe("new");
    expect(client.query).toHaveBeenCalledTimes(3);
  });
});

describe("batched financial writes", () => {
  it("links each entry pair to its own ledger header across chunk boundaries", async () => {
    const { postLedgerBatch } = await import("../src/services/ledgerService.js");
    const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };
    const items = Array.from({ length: 501 }, (_, i) => ({
      cycleId: "cycle", cycleMemberId: String(i), amount: i+1,
      transactionType: "SAVINGS_INTEREST",
      entries: [{ accountType: "SAVINGS_INTEREST", debit: i+1 }, { accountType: "ADJUSTMENT", credit: i+1 }],
    }));
    const ids = await postLedgerBatch(client,items);
    expect(new Set(ids).size).toBe(items.length);
    const headers = client.query.mock.calls.slice(0,3).flatMap(call => call[1]);
    const entries = client.query.mock.calls.slice(3).flatMap(call => call[1]);
    for (const i of [0,124,125,249,250,499,500]) {
      expect(headers[i*10+9]).toBe(ids[i]);
      expect(entries[i*14]).toBe(ids[i]);
      expect(entries[i*14+7]).toBe(ids[i]);
      expect(entries[i*14+4]).toBe(i+1);
      expect(entries[i*14+12]).toBe(i+1);
    }
  });
  it("validates the entire batch before issuing any write", async () => {
    const { postLedgerBatch } = await import("../src/services/ledgerService.js");
    const client = { query: vi.fn() };
    const entries = [{accountType:"CASH_POOL",debit:20},{accountType:"ADJUSTMENT",credit:20}];
    await expect(postLedgerBatch(client,[{amount:20,entries},{amount:19,entries}])).rejects.toThrow("amount");
    expect(client.query).not.toHaveBeenCalled();
  });
});
