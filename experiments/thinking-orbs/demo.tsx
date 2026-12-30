import React from "react";
import { createRoot } from "react-dom/client";
import { ThinkingOrbs } from "./ThinkingOrbs";

export default function App() {
  return <ThinkingOrbs />;
}

const app = document.getElementById("app");
if (app) createRoot(app).render(<React.StrictMode><App /></React.StrictMode>);
