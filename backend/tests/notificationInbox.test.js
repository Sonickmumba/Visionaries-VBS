import { stageSummaries, expandBatch, dispatchPage } from "../src/services/channelDelivery.js";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { it, expect } from "vitest";
import { countUnreadNotifications, listNotifications, markNotificationsRead } from "../src/services/notificationService.js";

it("pages tied timestamps and marks only the caller's entire visible inbox", async () => {
  const db = new PGlite({extensions:{pgcrypto}});
  const query = async (...args) => {
    const result = await db.query(...args);
    return { ...result, rowCount: result.affectedRows };
  };
  try {
    for (const file of readdirSync("migrations").filter(f=>f.endsWith(".sql")).sort()) {
      await db.exec(readFileSync("migrations/"+file,"utf8"));
    }
    const [user, peer] = (await query(`INSERT INTO users(email,password_hash,role)
      SELECT i||'@example.org','unused','MEMBER' FROM generate_series(1,2) i RETURNING id`)).rows;
    await db.exec(`INSERT INTO members(user_id,first_name,last_name) SELECT id,'Test','Member' FROM users;
      INSERT INTO cycles(name,start_date,end_date,status,savings_cap,
      minimum_borrowing_amount,savings_interest_rate,loan_interest_rate,common_interest_rate,
      declaration_start_day,declaration_end_day,payout_start_day,payout_end_day)
      VALUES ('Test','2026-01-01','2026-12-31','ACTIVE',30000,20000,0.15,0.15,0.15,28,3,4,5);
      INSERT INTO cycle_members(cycle_id,member_id) SELECT c.id,m.id FROM cycles c CROSS JOIN members m;
      INSERT INTO cycle_months(cycle_id,month_number,period_start,period_end,
      declaration_window_start,declaration_window_end,payout_window_start,payout_window_end)
      SELECT id,i,current_date,current_date,current_date,current_date,current_date,current_date
      FROM cycles CROSS JOIN generate_series(1,2) i`);
    user.role = peer.role = "MEMBER";
    await db.exec(`INSERT INTO notifications(type,title,message,cycle_id,cycle_month_id)
      SELECT 'LOAN_DISBURSED','Loan','Shared',cycle_id,id FROM cycle_months CROSS JOIN generate_series(1,116) WHERE month_number=1;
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
    await db.exec("INSERT INTO notifications(type,title,message,cycle_id,cycle_month_id) SELECT 'PENALTY','Penalty','Shared',cycle_id,id FROM cycle_months WHERE month_number=2");
    expect((await listNotifications(query,{user,filter:"financial"})).unreadCount).toBe(1);

    // The user joined in month two. Peer activity remains visible in that month only.
    await query(`INSERT INTO cycle_participation_events(cycle_member_id,from_month,previous_status,status,reason,changed_by)
      SELECT cm.id,2,'INACTIVE','ACTIVE','Joined',$1 FROM cycle_members cm
      JOIN members m ON m.id=cm.member_id WHERE m.user_id=$1`,[user.id]);
    await db.exec(`INSERT INTO notifications(type,title,message,expires_at)
      VALUES ('GROUP_ANNOUNCEMENT','Expired','Old',now()-interval '1 minute');
      INSERT INTO notifications(type,title,message) VALUES ('LOAN_DISBURSED','Missing scope','Hidden');
      DELETE FROM notification_read_receipts`);
    expect(await countUnreadNotifications(query,{user})).toBe(1);
    expect(await markNotificationsRead(query,{user,notificationIds})).toEqual({read:0});
    expect(await markNotificationsRead(query,{user,all:true})).toEqual({read:1});
    expect((await listNotifications(query,{user})).data.map(n=>n.title)).toEqual(['Penalty']);
    expect(await countUnreadNotifications(query,{user:peer})).toBe(118);
    for (const role of ['ADMIN','AUDITOR']) {
      const staff = await listNotifications(query,{user:{...user,role},limit:200});
      expect(staff.data.some(n=>n.title==='Direct')).toBe(false);
      expect(staff.data.some(n=>n.title==='Approval')).toBe(role==='ADMIN');
    }

    // A former cycle participant retains earlier peer notices and personal mail.
    await db.exec("BEGIN");
    await query(`INSERT INTO cycle_participation_events(cycle_member_id,from_month,previous_status,status,reason,changed_by)
      SELECT cm.id,2,'ACTIVE','INACTIVE','Left',$1 FROM cycle_members cm
      JOIN members m ON m.id=cm.member_id WHERE m.user_id=$1`,[peer.id]);
    await query(`UPDATE cycle_members SET status='INACTIVE' WHERE member_id IN
      (SELECT id FROM members WHERE user_id=$1)`,[peer.id]);
    await db.exec(`INSERT INTO notifications(type,title,message,cycle_id)
      SELECT 'SHAREOUT_POSTED','Statement','Posted',id FROM cycles;
      INSERT INTO notifications(type,title,message,cycle_id)
      SELECT 'LOAN_DISBURSED','Missing month','Hidden',id FROM cycles`);
    const history = await listNotifications(query,{user:peer,limit:200});
    expect(history.data).toHaveLength(118);
    expect(new Set(history.data.map(n=>n.title))).toEqual(new Set(['Loan','Direct','Statement']));
    await db.exec("ROLLBACK");

    // Two months in one bucket. The newest notice belongs to the inaccessible month.
    await db.exec(`UPDATE app_settings SET value='{"pushEnabled":true}' WHERE key='notification_preferences';
      INSERT INTO notification_channels(user_id,channel,destination,opted_at)
      SELECT id,'push',id::text,now()-interval '2 hours' FROM users;
      UPDATE notifications SET created_at=date_trunc('hour',now())-interval '30 minutes'
        + CASE WHEN title='Loan' THEN interval '1 second' ELSE interval '0 seconds' END`);
    const events = (await query("SELECT DISTINCT ON(title) id FROM notifications WHERE title IN ('Loan','Penalty')")).rows;
    await stageSummaries(db,events);
    expect(await expandBatch(db)).toBe(true);
    expect(await expandBatch(db)).toBe(true);
    expect(await expandBatch(db)).toBe(false);
    expect((await query(`SELECT n.title FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
      JOIN notification_channels s ON s.id=d.subscription_id WHERE s.user_id=$1`,[user.id])).rows).toEqual([{title:'Penalty'}]);
    await query("UPDATE members SET is_active=false WHERE user_id=$1",[user.id]);
    expect((await listNotifications(query,{user})).data).toEqual([]);
    const sent = [];
    await dispatchPage(query,async job=>sent.push(job.destination),{push:true});
    expect(sent).toEqual([peer.id]);
  } finally {
    await db.close();
  }
}, 20000);
