import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ChatApp } from "./ChatApp.tsx";
import "katex/dist/katex.min.css";
import "highlight.js/styles/github.css";
import "../../../ui/globals.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ChatApp />
  </StrictMode>,
);
