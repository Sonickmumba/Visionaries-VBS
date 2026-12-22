import React, { createContext, useContext } from "react";
import { Button } from "../components/ui/index.jsx";

// Presentation only. Each write remains subject to the server's role checks.
export const WorkspaceRole = createContext("ADMIN");

export function AdminOnly({ children }) {
  return useContext(WorkspaceRole) === "ADMIN" ? children : null;
}

export function AdminButton(props) {
  return <AdminOnly><Button {...props} /></AdminOnly>;
}
