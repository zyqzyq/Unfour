import React from "react";
import ReactDOM from "react-dom/client";
import { loader } from "@monaco-editor/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  I18nProvider,
  ThemeProvider,
  initializeTheme,
  setEditorWorkerUrl,
  type I18nResources,
} from "@unfour/ui";
import App from "./App";
import { DesktopErrorBoundary } from "./DesktopErrorBoundary";
import { accountI18nResources } from "./features/account";
import { cloudSyncI18nResources } from "./features/cloud-sync";
import { updateI18nResources } from "./features/update";
import { telemetryI18nResources } from "./features/telemetry";
import "@unfour/ui/styles.css";
import "@unfour/app-shell/styles.css";
import "./styles.css";

const monacoRoot = new URL(`${import.meta.env.BASE_URL}monaco/vs/`, document.baseURI);
loader.config({ paths: { vs: monacoRoot.href.slice(0, -1) } });
setEditorWorkerUrl(new URL("worker.js", monacoRoot));

const queryClient = new QueryClient({
  defaultOptions: {
    // These hooks dispatch desktop IPC. Only the Rust driver knows whether
    // a particular target (local file, LAN, tunnel, etc.) is available.
    // Never queue a confirmed command for a browser reconnect event.
    mutations: { networkMode: "always", retry: false },
    queries: {
      networkMode: "always",
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});
const initialTheme = initializeTheme();
const desktopFeatureI18nResources: I18nResources = {
  en: {
    ...accountI18nResources.en,
    ...cloudSyncI18nResources.en,
    ...updateI18nResources.en,
    ...telemetryI18nResources.en,
  },
  "zh-CN": {
    ...accountI18nResources["zh-CN"],
    ...cloudSyncI18nResources["zh-CN"],
    ...updateI18nResources["zh-CN"],
    ...telemetryI18nResources["zh-CN"],
  },
};

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultThemeMode={initialTheme}>
        <I18nProvider resources={desktopFeatureI18nResources}>
          <DesktopErrorBoundary>
            <App />
          </DesktopErrorBoundary>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
