import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/poppins/latin-700.css";
import { App } from "./App.jsx";
import "./styles/app.css";
import "./styles/tailwind.css";
import "./styles/visual-polish.css";
import "./styles/redesign.css";

createRoot(document.getElementById("root")).render(<App />);
