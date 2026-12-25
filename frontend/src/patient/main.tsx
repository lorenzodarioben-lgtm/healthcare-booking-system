import { render } from "preact";
import "../styles/tokens.css";
import "../styles/patient.css";
import { ErrorBoundary } from "../shared/ErrorBoundary";
import { App } from "./App";

render(
  <ErrorBoundary workspace="patient portal">
    <App />
  </ErrorBoundary>,
  document.getElementById("app")!
);
