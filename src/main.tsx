import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./layout.css";
import { applyDisplay } from "./ui/display";

// Text size and contrast chosen on this device, before anything renders.
applyDisplay();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
