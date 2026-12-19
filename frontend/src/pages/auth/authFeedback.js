import { useEffect, useState } from "react";

export function passwordError(password) {
  if (password.trim() !== password) return "Remove spaces at the start or end.";
  if (password.length < 10) return "Password must be at least 10 characters.";
  if (new TextEncoder().encode(password).length > 72) return "Use a shorter password (maximum 72 bytes).";
  const missing = [];
  if (!/[A-Z]/.test(password)) missing.push("an uppercase letter");
  if (!/[a-z]/.test(password)) missing.push("a lowercase letter");
  if (!/[0-9]/.test(password)) missing.push("a number");
  if (!/[^a-zA-Z0-9]/.test(password)) missing.push("a symbol");
  return missing.length ? "Add " + missing.join(", ") + "." : "";
}

// Recalculate from the deadline when a background tab wakes up. No polling.
export function useCountdown() {
  const [seconds, setSeconds] = useState(0);
  const [deadline, setDeadline] = useState(0);
  useEffect(() => {
    if (!deadline) return;
    function tick() {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) setDeadline(0);
    }
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  return [seconds, value => {
    const duration = Number.isFinite(value) ? Math.max(0, value) : 0;
    setSeconds(duration);
    setDeadline(duration ? Date.now() + duration * 1000 : 0);
  }];
}
