import { useState } from "preact/hooks";
import type { Account } from "../lib/types";
import { IS_DEMO_MODE, createApiClient, humaneError, type Session } from "../lib/api";
import { DEMO_CREDENTIALS } from "../lib/demo-api";

export function AuthPanel({
  api,
  contextNote,
  onAuthenticated
}: {
  api: ReturnType<typeof createApiClient>;
  contextNote?: string;
  onAuthenticated: (session: Session) => void;
}) {
  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; requestId: string | null; fields: Record<string, string> } | null>(null);

  async function completeSession(token: string, fallbackUser: { email: string; role: Account["role"] }) {
    try {
      const me = await api.me(token);
      onAuthenticated({ token, account: me.data });
    } catch {
      onAuthenticated({ token, account: { email: fallbackUser.email, role: fallbackUser.role, patientId: null, fullName: fullName || null } });
    }
  }

  async function submit(event: Event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "signin") {
        const res = await api.login(email.trim(), password);
        if (res.data.user.role !== "patient") {
          setError({
            message:
              res.data.user.role === "admin"
                ? "This account belongs to clinic staff. Please use the separate staff operations workspace at /admin.html."
                : "This account role is not supported in the patient booking portal.",
            requestId: res.requestId,
            fields: {}
          });
          setBusy(false);
          return;
        }
        await completeSession(res.data.token, res.data.user);
      } else {
        const res = await api.register({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
          phone: phone.trim(),
          dateOfBirth: dateOfBirth.trim()
        });
        await completeSession(res.data.token, res.data.user);
      }
    } catch (err) {
      setError(humaneError(err));
      setBusy(false);
    }
  }

  async function signInDemoPatient() {
    if (!IS_DEMO_MODE || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.login(DEMO_CREDENTIALS.patient.email, DEMO_CREDENTIALS.patient.password);
      await completeSession(res.data.token, res.data.user);
    } catch (err) {
      setError(humaneError(err));
      setBusy(false);
    }
  }

  return (
    <div class="auth-card">
      {contextNote && <p style={{ margin: 0, fontSize: "0.94rem", color: "var(--ink)" }}>{contextNote}</p>}

      {IS_DEMO_MODE && (
        <div class="notice notice-info" style={{ flexDirection: "column", alignItems: "stretch", gap: "10px" }}>
          <div style={{ fontSize: "0.88rem" }}>
            <strong>Interactive browser preview:</strong> jump straight in with the synthetic demo patient, or create your own fictional account below.
          </div>
          <button type="button" class="btn btn-secondary" disabled={busy} onClick={signInDemoPatient}>
            Continue as demo patient ({DEMO_CREDENTIALS.patient.fullName})
          </button>
        </div>
      )}

      <div
        class="auth-tabs"
        role="tablist"
        aria-label="Account action"
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            setMode((m) => (m === "signin" ? "register" : "signin"));
            setError(null);
          }
        }}
      >
        <button
          type="button"
          role="tab"
          class="auth-tab"
          tabIndex={mode === "signin" ? 0 : -1}
          aria-selected={mode === "signin"}
          onClick={() => {
            setMode("signin");
            setError(null);
          }}
        >
          Sign in
        </button>
        <button
          type="button"
          role="tab"
          class="auth-tab"
          tabIndex={mode === "register" ? 0 : -1}
          aria-selected={mode === "register"}
          onClick={() => {
            setMode("register");
            setError(null);
          }}
        >
          Create account
        </button>
      </div>

      {error && (
        <div class="notice notice-error" role="alert">
          <div>
            {error.message}
            {error.requestId && <span class="notice-ref">Reference: {error.requestId}</span>}
          </div>
        </div>
      )}

      <form class="form-stack" onSubmit={submit} noValidate>
        {mode === "register" && (
          <div class="field">
            <label for="auth-fullname">Full name</label>
            <input
              id="auth-fullname"
              name="fullName"
              type="text"
              class="input"
              autocomplete="name"
              required
              placeholder="e.g. Alex Morgan"
              value={fullName}
              aria-invalid={Boolean(error?.fields.fullName)}
              onInput={(e) => setFullName((e.currentTarget as HTMLInputElement).value)}
            />
            {error?.fields.fullName && <span class="field-error">{error.fields.fullName}</span>}
          </div>
        )}

        <div class="field">
          <label for="auth-email">Email address</label>
          <input
            id="auth-email"
            name="email"
            type="email"
            class="input"
            autocomplete={mode === "signin" ? "username" : "email"}
            required
            placeholder="alex.morgan@example.test"
            value={email}
            aria-invalid={Boolean(error?.fields.email)}
            onInput={(e) => setEmail((e.currentTarget as HTMLInputElement).value)}
          />
          {error?.fields.email && <span class="field-error">{error.fields.email}</span>}
        </div>

        <div class="field">
          <label for="auth-password">Password</label>
          <input
            id="auth-password"
            name="password"
            type="password"
            class="input"
            autocomplete={mode === "signin" ? "current-password" : "new-password"}
            required
            minLength={mode === "register" ? 12 : 8}
            value={password}
            aria-invalid={Boolean(error?.fields.password)}
            onInput={(e) => setPassword((e.currentTarget as HTMLInputElement).value)}
          />
          {mode === "register" && (
            <span class="field-hint">Use at least 12 characters, avoiding common passwords or 6+ repeated characters. Fictional demo details only.</span>
          )}
          {error?.fields.password && <span class="field-error">{error.fields.password}</span>}
        </div>

        {mode === "register" && (
          <div class="form-row-2">
            <div class="field">
              <label for="auth-phone">Phone (optional)</label>
              <input
                id="auth-phone"
                name="phone"
                type="tel"
                class="input"
                autocomplete="tel"
                placeholder="+61 400 000 000"
                value={phone}
                aria-invalid={Boolean(error?.fields.phone)}
                onInput={(e) => setPhone((e.currentTarget as HTMLInputElement).value)}
              />
              {error?.fields.phone && <span class="field-error">{error.fields.phone}</span>}
            </div>
            <div class="field">
              <label for="auth-dob">Date of birth (optional)</label>
              <input
                id="auth-dob"
                name="dateOfBirth"
                type="date"
                class="input"
                autocomplete="bday"
                value={dateOfBirth}
                aria-invalid={Boolean(error?.fields.dateOfBirth)}
                onInput={(e) => setDateOfBirth((e.currentTarget as HTMLInputElement).value)}
              />
              {error?.fields.dateOfBirth && <span class="field-error">{error.fields.dateOfBirth}</span>}
            </div>
          </div>
        )}

        <button type="submit" class="btn btn-primary btn-lg" disabled={busy}>
          {busy ? (mode === "signin" ? "Signing in…" : "Creating account…") : mode === "signin" ? "Sign in and continue" : "Create account and continue"}
        </button>

        <p class="field-hint" style={{ margin: 0 }}>
          Portfolio environment: synthetic patient records only — do not enter real health or personal information.
        </p>
      </form>
    </div>
  );
}
