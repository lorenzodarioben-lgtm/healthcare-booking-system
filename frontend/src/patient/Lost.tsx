import "../styles/pass.css";
import { useArrival } from "../lib/router.ts";
import { Arrow } from "../ui/atoms.tsx";
import { Page } from "./Page.tsx";
import { Photo } from "./parts.tsx";

export default function Lost() {
  useArrival("Page not found");
  return (
    <Page name="lost">
      <h1 class="sign sign--page" tabIndex={-1} data-arrive>
        Nothing washed up here
      </h1>
      <p class="page__lead">There’s no page at this address. The link may be old, or a letter may be missing from it.</p>
      <div class="acts">
        <a class="act" href="/">
          Go to the clinic <Arrow />
        </a>
        <a class="link" href="/visits">
          Your visits
        </a>
      </div>
      <figure class="lost__view" aria-hidden="true">
        <Photo name="dusk-wide-in" alt="" width={2200} height={1280} />
      </figure>
    </Page>
  );
}
