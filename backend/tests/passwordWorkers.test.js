import { describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import { createPasswordPool } from "../src/auth/passwords.js";

describe("password workers", () => {
  it("reads existing bcrypt hashes and retains the configured cost when writing", async () => {
    const pool = createPasswordPool(2, 4);
    try {
      const password = "First sign-in 123! ñ";
      const previous = await bcrypt.hash(password, 10);
      const [valid, invalid, fresh] = await Promise.all([
        pool.compare(password, previous), pool.compare("incorrect", previous), pool.hash(password, 12),
      ]);
      expect(valid).toBe(true);
      expect(invalid).toBe(false);
      expect(bcrypt.getRounds(fresh)).toBe(12);
      expect(await bcrypt.compare(password, fresh)).toBe(true);
    } finally { pool.close(); }
  });

  it("limits waiting work, drains in order and recovers after saturation", async () => {
    const pool = createPasswordPool(1, 1);
    try {
      const first = pool.hash("test-one", 4);
      const second = pool.hash("test-two", 4);
      await expect(pool.hash("test-three", 4)).rejects.toMatchObject({status:503,code:"PASSWORD_BUSY"});
      const hashes = await Promise.all([first,second]);
      expect(await pool.compare("test-two", hashes[1])).toBe(true);
      expect(await pool.compare("test-one", hashes[0])).toBe(true);
    } finally { pool.close(); }
  });
});
