import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PairApp } from "./PairApp.tsx";
import "../../../ui/globals.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PairApp />
  </StrictMode>,
);
