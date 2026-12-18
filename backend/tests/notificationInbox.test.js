import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { it, expect } from "vitest";
import { countUnreadNotifications, listNotifications, markNotificationsRead } from "../src/services/notificationService.js";

it("pages tied timestamps and marks only the caller's entire visible inbox", async () => {
  const db = new PGlite();
  const query = async (...args) => {
    const result = await db.query(...args);
    return { ...result, rowCount: result.affectedRows };
  };
  try {
    for (const table of ["users","cycles","cycle_members","cycle_months"]) {
      await db.exec(`CREATE TABLE ${table}(id uuid PRIMARY KEY DEFAULT gen_random_uuid())`);
    }
    for (const file of ["007_persistent_notifications","008_notification_recipients_retention","017_notification_inbox"]) {
      await db.exec(readFileSync(`migrations/${file}.sql`, "utf8"));
    }
    const [user, peer] = (await query("INSERT INTO users SELECT gen_random_uuid() FROM generate_series(1,2) RETURNING id")).rows;
    user.role = peer.role = "MEMBER";
    await db.exec(`INSERT INTO notifications(type,title,message)
      SELECT 'LOAN_DISBURSED','Loan','Shared' FROM generate_series(1,116);
      INSERT INTO notifications(type,title,message,archived_at) VALUES ('NOTICE','Old','Archived',now());
      INSERT INTO notifications(type,title,message,audience) VALUES ('NOTICE','Approval','Admin','ADMIN')`);
    const direct = (await query("INSERT INTO notifications(type,title,message,recipient_mode) VALUES ('NOTICE','Direct','Private','USERS') RETURNING id")).rows[0];
    await query("INSERT INTO notification_recipients(notification_id,user_id) VALUES ($1,$2)",[direct.id,peer.id]);
    const page = await listNotifications(query,{user,limit:75});
    const next = await listNotifications(query,{user,limit:75,cursor:page.next,filter:"loans"});
    expect(next.next).toBeNull();
    expect(new Set([...page.data,...next.data].map(item => item.id)).size).toBe(116);
    const notificationIds = [...page.data.map(item => item.id),direct.id];
    expect(await markNotificationsRead(query,{user,notificationIds})).toEqual({read:75});
    const hidden = await listNotifications(query,{user,filter:"unread"});
    expect(hidden.unreadCount).toBe(41);
    expect(hidden.data).toEqual(next.data);
    expect(await markNotificationsRead(query,{user,all:true})).toEqual({read:41});
    expect(await markNotificationsRead(query,{user,all:true})).toEqual({read:0});
    expect(await countUnreadNotifications(query,{user})).toBe(0);
    expect(await countUnreadNotifications(query,{user:peer})).toBe(117);
    await db.exec("INSERT INTO notifications(type,title,message) VALUES ('PENALTY','Penalty','Shared')");
    expect((await listNotifications(query,{user,filter:"financial"})).unreadCount).toBe(1);
  } finally {
    await db.close();
  }
}, 20000);
