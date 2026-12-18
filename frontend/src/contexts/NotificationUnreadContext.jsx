import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { API_URL, api } from "../api/client.js";

const NotificationUnreadContext = createContext({ unreadCount: 0, connected: false, revision: 0 });

export function NotificationUnreadProvider({ user, children, notificationsApi = api }) {
  const [unreadCount, setUnreadCount] = useState(0);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [connected, setConnected] = useState(false);
  const sequence = useRef(0);
  const identity = user && JSON.stringify([user.id, user.role, user.email]);

  const refreshUnreadCount = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const response = await notificationsApi("/notifications/unread-count");
      if (request !== sequence.current) return;
      setUnreadCount(Number(response.unreadCount || 0));
      setError("");
    } catch (err) {
      if (request === sequence.current) setError(err.message || "Could not refresh unread count.");
    }
  }, [notificationsApi]);

  const timer = useRef(null);
  const channel = useRef(null);
  const broadcastRead = useCallback(() => channel.current?.postMessage("read"), []);
  // Combine local writes, tab updates and stream bursts into one persisted snapshot.
  const sync = useCallback(() => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      setRevision(value => value + 1);
      refreshUnreadCount();
    }, 200);
  }, [refreshUnreadCount]);

  useEffect(() => {
    setUnreadCount(0);
    setError("");
    setConnected(false);
    if (!identity) return;
    sync();
    let stream;
    let degraded = false;
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("notification-reads");
      channel.current.onmessage = sync;
    }
    if (typeof EventSource !== "undefined") {
      stream = new EventSource(`${API_URL}/notifications/stream?replay=0&signals=1`, { withCredentials: true });
      function updateStatus(event) {
        degraded = Boolean(JSON.parse(event.data || "{}").degraded);
        setConnected(!degraded);
      }
      stream.addEventListener("ready", event => {
        updateStatus(event);
        sync();
      });
      stream.addEventListener("heartbeat", updateStatus);
      stream.addEventListener("notification", sync);
      stream.addEventListener("read-sync", sync);
      stream.onerror = () => setConnected(false);
    }
    window.addEventListener("focus", sync);
    const fallback = setInterval(() => {
      if (!document.hidden && (degraded || stream?.readyState !== 1)) sync();
    }, 45000 + Math.random() * 15000);
    return () => {
      ++sequence.current;
      clearTimeout(timer.current);
      timer.current = null;
      channel.current?.close();
      channel.current = null;
      clearInterval(fallback);
      window.removeEventListener("focus", sync);
      stream?.close();
    };
  }, [identity, refreshUnreadCount, sync]);

  return (
    <NotificationUnreadContext.Provider value={{ unreadCount, revision, connected, error, sync, broadcastRead }}>
      {children}
    </NotificationUnreadContext.Provider>
  );
}

export function useNotificationUnread() {
  return useContext(NotificationUnreadContext);
}
