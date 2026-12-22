import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/tokens-local.css";
import "./styles/app.css";
import "./styles/panels.css";
import "./styles/panels2.css";
import { StoreProvider } from "./store/store";
import { App } from "./App";

const host = document.getElementById("root");
if (!host) throw new Error("找不到 #root 挂载点");

createRoot(host).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>,
);
