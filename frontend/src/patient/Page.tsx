import "../styles/patient.css";
import type { ComponentChildren } from "preact";
import { Wordmark } from "../ui/atoms.tsx";
import { Foot, Nav, type Here } from "./parts.tsx";

/** The sheet every page but the room is written on. */
export function Page({
  current,
  children,
  name,
}: {
  current?: Here;
  children: ComponentChildren;
  name: string;
}) {
  return (
    <div class={`page page--${name}`}>
      <header class="page__top">
        <Wordmark />
        <Nav current={current} />
      </header>
      <main id="content" class="page__main">
        {children}
      </main>
      <Foot />
    </div>
  );
}
