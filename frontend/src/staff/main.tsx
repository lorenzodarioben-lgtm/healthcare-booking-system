import { render } from "preact";
import "../styles/tokens.css";
import "../styles/staff.css";
import { ErrorBoundary } from "../shared/ErrorBoundary";
import { App } from "./App";

render(
  <ErrorBoundary workspace="staff operations">
    <App />
  </ErrorBoundary>,
  document.getElementById("app")!
);
