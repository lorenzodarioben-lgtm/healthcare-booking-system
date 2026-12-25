import { render } from "preact";
import "../styles/tokens.css";
import "../styles/observatory.css";
import { ErrorBoundary } from "../shared/ErrorBoundary";
import { App } from "./App";

render(
  <ErrorBoundary workspace="Booking Observatory">
    <App />
  </ErrorBoundary>,
  document.getElementById("app")!
);
