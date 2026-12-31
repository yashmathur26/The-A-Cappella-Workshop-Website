import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { watchForProblems } from "./lib/report-problem";
import { loadEdits } from "./lib/site-content";
import "./index.css";

watchForProblems();
void loadEdits().then(() =>
  createRoot(document.getElementById("root")!).render(<ErrorBoundary><App /></ErrorBoundary>),
);
