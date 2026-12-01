import "./zodConfig";
import "./legacyStorage";
import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { App } from "./App";
import { configureApiClient } from "./apiClient";
import { AuthProvider } from "./auth/AuthProvider";
import { startMonitoring } from "./monitoring";
import { createQueryClient } from "./queryClient";
import { applyTheme, readCachedTheme } from "./theme";
import "./index.css";

configureApiClient();
void startMonitoring();
applyTheme(readCachedTheme(), false);

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={createQueryClient()}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
      <ReactQueryDevtools />
    </QueryClientProvider>
  </StrictMode>,
);
