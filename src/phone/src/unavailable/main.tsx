import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { UnavailableApp } from "./UnavailableApp.tsx";
import "../../../ui/globals.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <UnavailableApp />
  </StrictMode>,
);
