import React, { useEffect, useState } from "react";
import { Bell, ChevronRight, ClipboardList, FileBarChart, FileText, LogOut, Menu, AlertTriangle, HandCoins } from "lucide-react";
import { DeliveryPreferences } from "../DeliveryPreferences.jsx";
import { api } from "../../api/client.js";
import {
  Alert,
  Badge,
  Button,
  MobileScreenShell,
  Skeleton,
} from "../../components/ui/index.jsx";
import { Page } from "../../layouts/AppLayouts.jsx";
import { chooseActiveMembership } from "./MemberDashboardPage.jsx";
import "../../styles/member-more.css";


const sections = {
  "Financial services": [
    { title: "Statements", subtitle: "View your full member statement", icon: FileText, page: "my-statement" },
    { title: "My penalties", subtitle: "View charges and payments", icon: AlertTriangle, page: "my-penalties" },
    { title: "My shareout", subtitle: "View end-of-cycle details", icon: HandCoins, page: "my-shareout" },
    { title: "Declarations", subtitle: "Submit savings, repayments, and loan requests", icon: ClipboardList, page: "my-declaration" },
  ],
  "Group information": [
    { title: "Reports", subtitle: "Transparent group reports", icon: FileBarChart, page: "my-reports" },
    { title: "Notifications", subtitle: "Group activity and approvals", icon: Bell, page: "my-notifications" },
  ],
};

function memberName(member) {
  return `${member?.first_name || ""} ${member?.last_name || ""}`.trim() || "Member";
}

function initials(name) {
  return String(name || "M").split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

export async function loadMemberMoreData({ memberApi = api } = {}) {
  const me = await memberApi("/auth/me");
  const activeMembership = chooseActiveMembership(me.cycleMemberships || []);
  return { me, activeMembership };
}

export function MemberMorePage({ setPage, onLogout, memberApi = api, initialData = null }) {
  const [data, setData] = useState(initialData);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(initialData === null);

  async function load() {
    setLoading(true);
    setError("");
    try {
      setData(await loadMemberMoreData({ memberApi }));
    } catch (err) {
      setError("Member profile could not load.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (initialData === null) load();
  }, []);

  const member = data?.me?.member;
  const name = memberName(member);
  const membership = data?.activeMembership;
  const status = member?.is_active === false ? "Inactive" : membership?.status?.replaceAll("_"," ") ||
    (membership ? "Status unavailable" : "No cycle membership");
  return (
    <Page className="member-more-page grid gap-0" title="More">
      {error ? <Alert tone="danger" title="Profile failed">{error}</Alert> : null}
      <div className="member-more-mobile">
        <MobileScreenShell>
          {loading ? <section className="panel rounded-app border border-mist bg-cream p-4 shadow-soft"><Skeleton lines={8} /></section> : error ? <Button onClick={load}>Retry profile</Button> : (
            <section className="member-more-hero" aria-label="Member profile summary">
              <div className="member-more-topbar">
                <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("open-mobile-nav"))} aria-label="Open menu"><Menu size={18} aria-hidden="true" /></button>
                <button type="button" onClick={() => setPage?.("my-notifications")} aria-label="Notifications"><Bell size={18} aria-hidden="true" /></button>
              </div>
              <div className="member-more-avatar" aria-hidden="true">{initials(name)}</div>
              <div>
                <h2>{name}</h2>
                <Badge text={status} tone={status === "ACTIVE" ? "green" : "amber"} />
                <p>{membership?.cycle_name}</p>
                <p>Member number · {member?.member_code || "Unavailable"}</p>
              </div>
            </section>
          )}
          {Object.entries(sections).map(([heading, destinations]) =>
            <section key={heading} className="member-more-menu" aria-label={heading}>
              <h2 className="px-4 pt-4 text-lg font-bold">{heading}</h2>
              {destinations.map(item => (
                <button
                  key={item.title}
                  type="button"
                  className="member-more-menu-row"
                  onClick={() => setPage?.(item.page)}
                  aria-label={`Open ${item.title}`}
                >
                  <span className="member-more-menu-icon"><item.icon size={18} aria-hidden="true" /></span>
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.subtitle}</small>
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              ))}
            </section>)}
            <section className="member-support" aria-label="Account preferences and help">
              <h2 className="text-lg font-bold">Account</h2>
              <details><summary>Profile</summary>
                <p>{name} · {member?.member_code || "Number unavailable"}</p>
                <p className="break-words">{data?.me?.user?.email}</p>
                <p>Contact your administrator to correct your membership details.</p>
              </details>
              <details><summary>Security</summary>
                <p>To reset your password, sign out and select Forgot password on the login screen. Never share a verification code. Signing out ends this session.</p>
              </details>
              <DeliveryPreferences api={memberApi} />
              <details>
                <summary>Help</summary>
                <p>Use Declare to review your monthly payment. Open Reports to compare group activity with your statement. For a discrepancy, contact your administrator with the cycle, month and transaction reference.</p>
              </details>
              <button className="member-more-menu-row danger" type="button" onClick={onLogout} disabled={!onLogout}>
                <span className="member-more-menu-icon"><LogOut size={18} /></span>
                <span><strong>Log out</strong><small>Sign out from this device</small></span><ChevronRight size={18} />
              </button>
            </section>
        </MobileScreenShell>
      </div>
    </Page>
  );
}
