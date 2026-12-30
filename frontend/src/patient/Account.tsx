import { useEffect, useId, useRef, useState } from "preact/hooks";
import { ApiError } from "../lib/api.ts";
import { CLEARED_NIGHTLY } from "../lib/host.ts";
import {
  patientSession,
  useSession,
  type SessionStore,
} from "../lib/session.ts";
import { Arrow, Note } from "../ui/atoms.tsx";
import { plainly } from "../ui/data.ts";

/** What went wrong, next to the field it belongs to, and never what was typed. */
function explain(
  error: unknown,
  joining: boolean,
): { form?: string; email?: string; password?: string; fullName?: string } {
  if (!(error instanceof ApiError))
    return { form: "Something went wrong here. Please try again." };
  if (
    error.code === "INVALID_CREDENTIALS" ||
    (error.status === 401 && !joining)
  )
    return { form: "That email and password don’t match an account." };
  if (error.code === "WRONG_DOOR")
    return { form: "That account isn’t for this entrance." };
  if (error.status === 409)
    return {
      email: "There’s already an account with this email. Sign in instead.",
    };
  if (error.code === "VALIDATION_ERROR") {
    const fields = Object.keys(error.fields).join(" ");
    return {
      email: /email/.test(fields)
        ? "Enter an email address, like name@example.com."
        : undefined,
      password: /password/.test(fields)
        ? "Use at least 12 characters, and not one that’s easy to guess."
        : undefined,
      fullName: /fullName/.test(fields)
        ? "Enter a name of at least two letters."
        : undefined,
      form: /email|password|fullName/.test(fields) ? undefined : error.message,
    };
  }
  return { form: plainly(error) };
}

export function Account({
  store = patientSession,
  why,
  submit = "Sign in",
  join = true,
  onDone,
}: {
  store?: SessionStore;
  why?: string;
  submit?: string;
  join?: boolean;
  onDone?: () => void;
}) {
  const id = useId();
  const { ended } = useSession(store);
  const [mode, setMode] = useState<"in" | "join">("in");
  const [wrong, setWrong] = useState<ReturnType<typeof explain>>({});
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const joining = mode === "join";

  useEffect(() => {
    const field = wrong.fullName
      ? "fullName"
      : wrong.email
        ? "email"
        : wrong.password || wrong.form
          ? "password"
          : null;
    if (field)
      form.current
        ?.querySelector<HTMLInputElement>(`[name="${field}"]`)
        ?.focus();
  }, [wrong]);

  const send = async (event: Event) => {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(form.current!);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const local: ReturnType<typeof explain> = {};
    if (joining && text("fullName").length < 2)
      local.fullName = "Enter a name of at least two letters.";
    if (!/^\S+@\S+\.\S+$/.test(text("email")))
      local.email = "Enter an email address, like name@example.com.";
    if (joining && String(data.get("password")).length < 12)
      local.password = "Use at least 12 characters.";
    else if (!data.get("password")) local.password = "Enter your password.";
    setWrong(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const password = String(data.get("password"));
      if (joining)
        await store.register({
          fullName: text("fullName"),
          email: text("email"),
          password,
        });
      else await store.signIn(text("email"), password);
      onDone?.();
    } catch (error) {
      setWrong(explain(error, joining));
      setBusy(false);
    }
  };

  const field = (
    name: "fullName" | "email" | "password",
    label: string,
    props: Record<string, unknown>,
    hint?: string,
  ) => (
    <div class="field">
      <label for={`${id}${name}`}>{label}</label>
      <input
        id={`${id}${name}`}
        name={name}
        required
        aria-invalid={wrong[name] ? true : undefined}
        aria-describedby={
          wrong[name]
            ? `${id}${name}-wrong`
            : hint
              ? `${id}${name}-hint`
              : undefined
        }
        {...props}
      />
      {wrong[name] ? (
        <span class="wrong" id={`${id}${name}-wrong`}>
          {wrong[name]}
        </span>
      ) : (
        hint && <small id={`${id}${name}-hint`}>{hint}</small>
      )}
    </div>
  );

  return (
    <section class="account">
      {(ended || why) && (
        <Note
          title={
            ended
              ? "Your session ended. Sign in again and we’ll carry on from here."
              : why
          }
        />
      )}
      {join && (
        <div class="account__switch" role="group" aria-label="Account">
          <button
            type="button"
            aria-pressed={!joining}
            onClick={() => {
              setMode("in");
              setWrong({});
            }}
          >
            Sign in
          </button>
          <button
            type="button"
            aria-pressed={joining}
            onClick={() => {
              setMode("join");
              setWrong({});
            }}
          >
            Create an account
          </button>
        </div>
      )}
      <form
        ref={form}
        class="account__form"
        onSubmit={send}
        noValidate
        autocomplete="on"
      >
        {joining &&
          field(
            "fullName",
            "Name",
            { type: "text", autocomplete: "name", maxLength: 120 },
            CLEARED_NIGHTLY
              ? "A made-up name is best. This is a demonstration, and it’s cleared every night."
              : "A made-up name is best. This is a demonstration.",
          )}
        {field("email", "Email", {
          type: "email",
          autocomplete: joining ? "email" : "username",
          inputMode: "email",
          autocapitalize: "none",
          spellcheck: false,
          maxLength: 254,
        })}
        {field(
          "password",
          "Password",
          {
            type: "password",
            autocomplete: joining ? "new-password" : "current-password",
            maxLength: 256,
          },
          joining
            ? "At least 12 characters. Don’t reuse a real one."
            : undefined,
        )}
        {wrong.form && (
          <p class="wrong" role="alert">
            {wrong.form}
          </p>
        )}
        <button
          class="act act--wide"
          type="submit"
          data-busy={busy || undefined}
          aria-disabled={busy}
        >
          <span>
            {busy
              ? joining
                ? "Creating your account"
                : "Signing in"
              : joining
                ? "Create account and continue"
                : submit}
          </span>
          <Arrow />
        </button>
      </form>
    </section>
  );
}
