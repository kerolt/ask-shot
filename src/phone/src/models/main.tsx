import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ModelsApp } from "./ModelsApp.tsx";
import "../../../ui/globals.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ModelsApp />
  </StrictMode>,
);
