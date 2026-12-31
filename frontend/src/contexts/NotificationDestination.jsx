import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api } from "../api/client.js";
import { Alert, Button } from "../components/ui/index.jsx";
import { useNotificationUnread } from "./NotificationUnreadContext.jsx";

const ReceiptContext = createContext(null);

// A successful render with loaded data acknowledges the destination. Loading,
// failed requests and render failures must leave the original notice unread.
export function useNotificationReady(ready) {
  const acknowledge = useContext(ReceiptContext);
  useEffect(() => {
    if (ready) acknowledge?.();
  }, [ready, acknowledge]);
}

export function NotificationDestination({ notificationId, children, notificationsApi = api }) {
  const { sync, broadcastRead } = useNotificationUnread();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  const acknowledge = useCallback(async () => {
    if (!notificationId || started.current) return;
    started.current = true;
    setFailed(false);
    try {
      await notificationsApi("/notifications/read?includeCount=0", {
        method:"POST", body:{notificationIds:[notificationId]},
      });
    } catch {
      setFailed(true);
    } finally {
      sync?.();
      broadcastRead?.();
    }
  }, [notificationId, notificationsApi, sync, broadcastRead]);
  return <ReceiptContext.Provider value={notificationId ? acknowledge : null}>
    {failed && <ReadFailure onRetry={() => { started.current = false; acknowledge(); }} />}
    {children}
  </ReceiptContext.Provider>;
}

export function ReadFailure({ onRetry }) {
  return <Alert tone="warning" title="Read status could not be confirmed">
    <Button type="button" variant="secondary" onClick={onRetry}>Retry read status</Button>
  </Alert>;
}

export class NotificationBoundary extends React.Component {
  state = { failed:false };
  static getDerivedStateFromError() { return { failed:true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <Alert tone="danger" title="Unable to display this page">
      <Button onClick={() => this.setState({failed:false})}>Try again</Button>
      {this.props.onBack && <Button variant="secondary" onClick={this.props.onBack}>Back to notifications</Button>}
    </Alert>;
  }
}
