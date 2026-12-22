import React, { Suspense, lazy, useEffect, useState } from "react";
import { api, clearSession } from "./api/client.js";
import { BrandMark } from "./components/BrandMark.jsx";
import { SplashScreen } from "./components/SplashScreen.jsx";
import { NotificationUnreadProvider } from "./contexts/NotificationUnreadContext.jsx";

function lazyNamed(loader, exportName) {
  return lazy(() => loader().then((module) => ({ default: module[exportName] })));
}

const preloadLoginPage = () => import("./pages/auth/LoginPage.jsx");
const preloadPasswordRecoveryPage = () => import("./pages/auth/PasswordRecoveryPage.jsx");
const preloadSignupPage = () => import("./pages/auth/SignupPage.jsx");
const preloadEmailVerificationPage = () => import("./pages/auth/EmailVerificationPage.jsx");
const preloadAcceptInvitationPage = () => import("./pages/auth/AcceptInvitationPage.jsx");

const LoginPage = lazyNamed(preloadLoginPage, "LoginPage");
const PasswordRecoveryPage = lazyNamed(preloadPasswordRecoveryPage, "PasswordRecoveryPage");
const SignupPage = lazyNamed(preloadSignupPage, "SignupPage");
const EmailVerificationPage = lazyNamed(preloadEmailVerificationPage, "EmailVerificationPage");
const AcceptInvitationPage = lazyNamed(preloadAcceptInvitationPage, "AcceptInvitationPage");
const PortalApp = lazyNamed(() => import("./PortalApp.jsx"), "PortalApp");

function LoadingFallback() {
  return (
    <SplashScreen />
  );
}

function DisabledAccount() {
  return (
    <main className="auth-shell">
      <section className="auth-brand">
        <BrandMark size="lg" className="auth-brand-mark" />
        <h1>Visionaries Village Banking</h1>
        <p>Cycle-based savings, lending, declarations, penalties, common interest, and monthly closing.</p>
        <div className="auth-note">Built as a financial operations system with auditability at the center.</div>
      </section>
      <section className="auth-card">
        <h2>Account disabled</h2>
        <p>Your account is not active. Contact an administrator before continuing.</p>
      </section>
    </main>
  );
}

export function App() {
  const [user, setUser] = useState(null);
  const [notice, setNotice] = useState("");
  const [logoutState, setLogoutState] = useState("");
  const [checkingSession, setCheckingSession] = useState(true);
  const [page, setPage] = useState("dashboard");
  const [navigationIntent, setNavigationIntent] = useState(null);
  const [showWelcomeSplash, setShowWelcomeSplash] = useState(() => (
    !new URLSearchParams(window.location.search).has("resetToken")
      && !new URLSearchParams(window.location.search).has("verifyToken")
      && !new URLSearchParams(window.location.search).has("inviteToken")
  ));
  const [authMode, setAuthMode] = useState(() => (
    new URLSearchParams(window.location.search).has("resetToken") ? "forgot"
      : new URLSearchParams(window.location.search).has("verifyToken") ? "verify"
        : new URLSearchParams(window.location.search).has("inviteToken") ? "invite"
          : "login"
  ));
  const [contact, setContact] = useState("");
  const [links, setLinks] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return {resetToken:params.get("resetToken") || "", verifyToken:params.get("verifyToken") || "",
      inviteToken:params.get("inviteToken") || ""};
  });
  const {resetToken, verifyToken, inviteToken} = links;
  useEffect(() => {
    const url = new URL(window.location.href);
    for (const key of ["resetToken", "verifyToken", "inviteToken"]) url.searchParams.delete(key);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url.href);
  }, []);
  function openAccess(mode, email = "") {
    setLinks({});
    setNotice("");
    setContact(email.trim().toLowerCase());
    setAuthMode(mode);
  }
  function openVerification(email) { openAccess("verify",email); }
  function backToLogin() { openAccess("login", contact); }
  const backToWelcome = resetToken ? undefined : () => {
    setShowWelcomeSplash(true);
    setAuthMode("login");
  };

  useEffect(() => {
    function end(event) {
      setContact("");
      setLinks({});
      setUser(null);
      setNavigationIntent(null);
      setLogoutState("");
      setAuthMode("login");
      setShowWelcomeSplash(false);
      setNotice(event.detail);
    }
    function changed(event) {
      if (event.key === "vb-session-change") clearSession("Your session changed in another tab. Please sign in again.");
    }
    window.addEventListener("session-ended", end);
    window.addEventListener("storage", changed);
    return () => {
      window.removeEventListener("session-ended", end);
      window.removeEventListener("storage", changed);
    };
  }, []);

  function notifyTabs() {
    try { localStorage.setItem("vb-session-change", String(Date.now())); } catch { /* private browsing */ }
  }

  function navigate(nextPage, intent = null) {
    setNavigationIntent(intent);
    setPage(nextPage);
  }

  useEffect(() => {
    let active = true;
    preloadLoginPage();
    api("/auth/me")
      .then((response) => {
        if (!active) return;
        setUser(response.user);
        navigate(response.user?.role === "MEMBER" ? "member-dashboard" : "dashboard");
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (user) return;
    if (authMode === "signup") preloadSignupPage();
    if (authMode === "forgot") preloadPasswordRecoveryPage();
    if (authMode === "verify") preloadEmailVerificationPage();
    if (authMode === "invite") preloadAcceptInvitationPage();
  }, [authMode, user]);

  const authFallback = authMode === "signup" ? (
    <SignupPage onVerifyEmail={openVerification} onSignup={(nextUser) => {
      setUser(nextUser);
      setShowWelcomeSplash(false);
      navigate(nextUser.role === "MEMBER" ? "member-dashboard" : "dashboard");
    }} onBackToLogin={backToLogin} onBackToWelcome={backToWelcome} />
  ) : authMode === "forgot" ? (
    <PasswordRecoveryPage
      initialEmail={contact}
      initialToken={resetToken}
      onBackToLogin={backToLogin}
      onBackToWelcome={backToWelcome}
    />
  ) : authMode === "verify" ? (
    <EmailVerificationPage
      email={contact}
      token={verifyToken}
      onBackToLogin={backToLogin}
    />
  ) : authMode === "invite" ? (
    <AcceptInvitationPage
      token={inviteToken}
      onAccepted={(nextUser) => {
        setLinks({});
        notifyTabs();
        setNotice("");
        setUser(nextUser);
        setShowWelcomeSplash(false);
        navigate(nextUser.role === "MEMBER" ? "member-dashboard" : "dashboard");
      }}
      onBackToLogin={backToLogin}
    />
  ) : (
    <LoginPage
      initialEmail={contact}
      onVerifyEmail={openVerification}
      onLogin={(nextUser) => {
        notifyTabs();
        setNotice("");
        setUser(nextUser);
        setShowWelcomeSplash(false);
        navigate(nextUser.role === "MEMBER" ? "member-dashboard" : "dashboard");
      }}
      onSignup={() => setAuthMode("signup")}
      onForgotPassword={email => openAccess("forgot",email)}
      onBackToWelcome={backToWelcome}
    />
  );

  async function logout() {
    setLogoutState("pending");
    try {
      await api("/auth/logout", { method: "POST", signal: AbortSignal.timeout(15000) });
    } catch {
      setLogoutState("failed");
      return;
    }
    notifyTabs();
    setLogoutState("");
    setNotice("");
    setUser(null);
    setContact("");
    if (resetToken || inviteToken || verifyToken) return;
    setShowWelcomeSplash(true);
    setAuthMode("login");
  }

  if (checkingSession) {
    return <LoadingFallback />;
  }

  if (logoutState) {
    return <main className="grid min-h-screen place-content-center gap-4 p-6 text-center">
      {logoutState === "pending" ? <p role="status">Signing out…</p> : <>
        <p role="alert">We couldn’t confirm logout. Your session may still be active.</p>
        <button className="btn primary" onClick={logout}>Retry logout</button>
      </>}
    </main>;
  }

  if (!user) {
    if (showWelcomeSplash) {
      return <SplashScreen onContinue={() => setShowWelcomeSplash(false)} />;
    }

    return <>
      {notice && authMode === "login" && <div role="status" className="bg-forest p-3 text-center text-white">{notice}</div>}
      <Suspense fallback={null}>{authFallback}</Suspense>
    </>;
  }

  if (resetToken || inviteToken || verifyToken) {
    return <main className="grid min-h-screen place-content-center gap-4 p-6 text-center">
      <h1 className="text-xl font-bold">You’re already signed in</h1>
      <p>Sign out to continue with the email link, or stay in your current account.</p>
      <button className="btn primary" onClick={logout}>Sign out and continue</button>
      <button className="btn secondary" onClick={() => setLinks({})}>Stay signed in</button>
    </main>;
  }

  if (user.is_active === false) {
    return <DisabledAccount />;
  }

  return (
    <Suspense fallback={<LoadingFallback />}>
      <NotificationUnreadProvider user={user} page={page}>
        <PortalApp key={JSON.stringify([user.id, user.role, user.email])} user={user} page={page} setPage={navigate} navigationIntent={navigationIntent} onLogout={logout} />
      </NotificationUnreadProvider>
    </Suspense>
  );
}
