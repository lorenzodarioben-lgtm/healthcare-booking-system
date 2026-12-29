import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { api, type Doctor, type Patient, type Visit } from "../lib/api.ts";
import { troubleOf } from "../lib/intent.ts";
import {
  addDays,
  clock,
  interval,
  isDate,
  longDate,
  shortDate,
  wall,
  year,
} from "../lib/time.ts";
import {
  Arrow,
  Check,
  Figures,
  Left,
  Note,
  Right,
  Waiting,
} from "../ui/atoms.tsx";
import { plainly, useLoad } from "../ui/data.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { changesBetween, lengthText, spanOf, zoneOf } from "./desk.ts";
import { WORDS } from "./Grid.tsx";
import { Loupe, type Glass } from "./Loupe.tsx";
import { NewPatient } from "./People.tsx";
import { useGuard, usePatientSearch } from "./useDesk.ts";
import { mayTake, type Placing, type Plan, type Saved } from "./usePlacing.ts";

export const LENGTHS = [15, 30, 45, 60, 75, 90, 105, 120];
const doctorOf = (doctors: Doctor[], id: number | null | undefined) =>
  doctors.find((doctor) => doctor.id === id);

interface Shared {
  placing: Placing;
  doctors: Doctor[];
  narrow: boolean;
  date: string;
  today: string;
  /** The place being proposed, magnified. */
  glass: Glass | null;
  onDate: (date: string) => void;
}

/** One visit, everything that can be done with it, and what just happened to it. */
export function VisitDetails({
  visit,
  saved,
  token,
  onClose,
  onChange,
  onSettled,
  ...shared
}: Shared & {
  visit: Visit;
  saved: Saved | null;
  token: string;
  onClose: () => void;
  onChange: (visit: Visit) => void;
  onSettled: () => void;
}) {
  const { placing, doctors } = shared;
  const doctor = doctorOf(doctors, visit.doctorId);
  const zone = zoneOf(doctor);
  const patient = useLoad(
    visit.patientId ? `patient:${visit.patientId}` : null,
    (signal) => api.patient(visit.patientId!, token, signal),
  );
  const [asking, setAsking] = useState<"Cancelled" | "Completed" | null>(null);
  const [told, setTold] = useState<{
    bad?: boolean;
    title: string;
    body?: string;
  } | null>(null);
  const moving =
    placing.plan?.kind === "move" && placing.plan.visit.id === visit.id;
  useEffect(() => setTold(null), [visit.id, moving]);
  useGuard(patient.error);
  const began = Date.parse(visit.startAt ?? visit.date) <= Date.now();
  const fixed = visit.status !== "Booked";
  const just =
    saved?.visit.id === visit.id && saved.visit.version === visit.version
      ? saved
      : null;
  const beforeZone = zoneOf(doctorOf(doctors, just?.before?.doctorId));

  /** Send one change and settle it against the record if the answer was lost or late. */
  async function send(
    change: { status?: Visit["status"]; notes?: string },
    done: string,
  ): Promise<boolean> {
    try {
      let next: Visit;
      try {
        next = await api.change(
          visit.id,
          { version: visit.version, ...change },
          token,
        );
      } catch (error) {
        const trouble = troubleOf(error);
        if (!["unknown", "stale", "ended"].includes(trouble)) throw error;
        const now = await api.visit(visit.id, token);
        const same =
          (change.status === undefined || now.status === change.status) &&
          (change.notes === undefined || now.notes === change.notes);
        onChange(now);
        if (!same) {
          const what = changesBetween(visit, now, doctors);
          setTold({
            bad: true,
            title: "Nothing was saved.",
            body: what.length
              ? `Someone changed the ${what.join(" and ")} while you had this open. These are the current details.`
              : "The clinic didn’t confirm it. You can try again.",
          });
          return false;
        }
        next = now;
      }
      onChange(next);
      setTold({ title: done });
      return true;
    } catch (error) {
      if (troubleOf(error) === "signin") onSettled();
      setTold({ bad: true, title: "Nothing was saved.", body: plainly(error) });
      return false;
    }
  }

  return (
    <div class="card" data-mode={moving ? "move" : "visit"}>
      <div class="card__top">
        <p class="status" data-status={visit.status}>
          {WORDS[visit.status]}
        </p>
        <button
          class="close"
          type="button"
          onClick={onClose}
          aria-label="Close these details"
        >
          <Cross />
        </button>
      </div>
      <h2 class="sign card__name" tabIndex={-1} data-details autofocus>
        {visit.patientName}
      </h2>
      {just && !moving && (
        <p class="card__told" role="status">
          <Check />
          {just.before
            ? `Moved from ${described(just.before, zone, beforeZone, visit)}.`
            : "Booked."}
        </p>
      )}
      {told && (
        <Note bad={told.bad} alert={told.bad} title={told.title}>
          {told.body}
        </Note>
      )}
      <dl class="facts">
        <When
          label={moving ? "Now" : "When"}
          startAt={visit.startAt}
          endAt={visit.endAt}
          date={visit.date}
          zone={zone}
        />
        {!moving && (
          <>
            <div>
              <dt>Clinician</dt>
              <dd>
                {doctor?.fullName ?? "Not recorded"}
                <span>
                  {[visit.specialist, doctor?.location]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </dd>
            </div>
            <div>
              <dt>Patient</dt>
              <dd>
                {patient.data ? (
                  <>
                    <a
                      class="link"
                      href={`/admin/people?q=${encodeURIComponent(patient.data.fullName)}&id=${patient.data.id}`}
                    >
                      Patient record
                    </a>
                    <span>{patient.data.phone || "No phone number"}</span>
                  </>
                ) : (
                  <span>
                    {patient.error
                      ? "Not available"
                      : visit.patientId
                        ? "Finding the record"
                        : "No linked record"}
                  </span>
                )}
              </dd>
            </div>
          </>
        )}
      </dl>
      {moving ? (
        <Choosing {...shared} plan={placing.plan!} current={visit} />
      ) : (
        <>
          <NoteEditor
            key={`${visit.id}:${visit.version}`}
            visit={visit}
            fixed={fixed}
            onSave={(notes) => send({ notes }, "Note saved.")}
          />
          {fixed ? (
            <p class="small">
              {visit.status === "Cancelled"
                ? "Cancelled visits keep their place in the record and free the time."
                : "Completed visits can’t be changed."}
            </p>
          ) : (
            <div class="card__acts">
              <button
                class="act act--wide"
                type="button"
                onClick={() => placing.move(visit)}
                data-reschedule
              >
                Reschedule <Arrow />
              </button>
              <div class="card__more">
                {began && (
                  <button
                    class="link"
                    type="button"
                    onClick={() => setAsking("Completed")}
                  >
                    Mark completed
                  </button>
                )}
                <button
                  class="link link--rust"
                  type="button"
                  onClick={() => setAsking("Cancelled")}
                >
                  Cancel visit
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {asking && (
        <Ask
          visit={visit}
          zone={zone}
          status={asking}
          onClose={() => setAsking(null)}
          onYes={async () => {
            await send(
              { status: asking },
              asking === "Cancelled"
                ? "Cancelled. The time is free again."
                : "Marked completed.",
            );
            setAsking(null);
          }}
        />
      )}
    </div>
  );
}

const described = (
  before: Visit,
  _zone: string,
  zone: string,
  after: Visit,
) => {
  const was = wall(before.startAt!, zone);
  const is = wall(after.startAt!, zone);
  return was.date === is.date
    ? clock(was.minutes)
    : `${shortDate(was.date)}, ${clock(was.minutes)}`;
};

export const Cross = () => (
  <svg
    viewBox="0 0 16 16"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    aria-hidden="true"
  >
    <path d="m3 3 10 10M13 3 3 13" />
  </svg>
);

function When({
  label,
  startAt,
  endAt,
  date,
  zone,
  tone,
}: {
  label: string;
  startAt?: string | null;
  endAt?: string | null;
  date: string;
  zone: string;
  tone?: string;
}) {
  const at = startAt ?? date;
  return (
    <div class="facts__when" data-tone={tone}>
      <dt>{label}</dt>
      <dd>
        <b class="sign time">
          <Figures>
            {startAt && endAt
              ? interval(startAt, endAt, zone)
              : clock(wall(at, zone).minutes)}
          </Figures>
        </b>
        <span>
          {longDate(wall(at, zone).date)}
          {startAt &&
            endAt &&
            `, ${lengthText((Date.parse(endAt) - Date.parse(startAt)) / 60_000)}`}
        </span>
      </dd>
    </div>
  );
}

function NoteEditor({
  visit,
  fixed,
  onSave,
}: {
  visit: Visit;
  fixed: boolean;
  onSave: (notes: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(visit.notes);
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <div class="card__note">
        {visit.notes && <p>{visit.notes}</p>}
        {!fixed && (
          <button class="link" type="button" onClick={() => setOpen(true)}>
            {visit.notes ? "Edit note" : "Add a note"}
          </button>
        )}
      </div>
    );
  return (
    <form
      class="field"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        const saved = await onSave(text.trim());
        setBusy(false);
        if (saved) setOpen(false);
      }}
    >
      <label for="visit-note">Note</label>
      <small id="visit-note-who">
        Not private: the patient’s account can read it.
      </small>
      <textarea
        id="visit-note"
        value={text}
        maxLength={2000}
        aria-describedby="visit-note-who"
        autofocus
        onInput={(event) => setText(event.currentTarget.value)}
      />
      <div class="card__more">
        <button
          class="act act--small"
          type="submit"
          data-busy={busy || undefined}
          disabled={busy || text.trim() === visit.notes}
        >
          Save note
        </button>
        <button class="link" type="button" onClick={() => setOpen(false)}>
          Leave it
        </button>
      </div>
    </form>
  );
}

function Ask({
  visit,
  zone,
  status,
  onClose,
  onYes,
}: {
  visit: Visit;
  zone: string;
  status: "Cancelled" | "Completed";
  onClose: () => void;
  onYes: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const cancelling = status === "Cancelled";
  const title = cancelling ? "Cancel this visit?" : "Mark it completed?";
  return (
    <Dialog title={title} onClose={() => !busy && onClose()}>
      <h2 class="sign sign--page">{title}</h2>
      <p>
        <b>{visit.patientName}</b>
        <br />
        {longDate(wall(visit.startAt ?? visit.date, zone).date)}
        {visit.startAt &&
          visit.endAt &&
          `, ${interval(visit.startAt, visit.endAt, zone)}`}
      </p>
      <p class="quiet">
        {cancelling
          ? "The time opens for other patients at once. A cancelled visit can’t be reopened. No message is sent from this demonstration."
          : "A completed visit can’t be moved, cancelled or reopened."}
      </p>
      <div class="dialog__acts">
        <button
          class="act"
          type="button"
          autofocus
          disabled={busy}
          onClick={onClose}
        >
          {cancelling ? "Keep the visit" : "Not yet"}
        </button>
        <button
          class={`act act--line${cancelling ? " act--rust" : ""}`}
          type="button"
          data-busy={busy || undefined}
          onClick={async () => {
            if (busy) return;
            setBusy(true);
            await onYes();
          }}
        >
          {cancelling ? "Cancel visit" : "Mark completed"}
        </button>
      </div>
    </Dialog>
  );
}

/** Making a visit for somebody: who, how long, then where on the paper. */
export function NewVisit({
  token,
  onClose,
  ...shared
}: Shared & { token: string; onClose: () => void }) {
  const { placing } = shared;
  const plan = placing.plan as Extract<Plan, { kind: "new" }>;
  return (
    <div class="card" data-mode="new">
      <div class="card__top">
        <p class="status">Not booked yet</p>
        <button
          class="close"
          type="button"
          onClick={onClose}
          aria-label="Close this new visit"
        >
          <Cross />
        </button>
      </div>
      <h2 class="sign card__name" tabIndex={-1} data-details autofocus>
        {plan.patient ? (
          plan.patient.fullName
        ) : (
          <>
            New visit
          </>
        )}
      </h2>
      <Who
        token={token}
        patient={plan.patient}
        onPick={(patient) => placing.revise({ patient })}
      />
      <div class="field">
        <label for="new-length">Length</label>
        <select
          id="new-length"
          value={plan.length}
          onChange={(event) =>
            placing.revise({ length: Number(event.currentTarget.value) })
          }
        >
          {LENGTHS.map((length) => (
            <option key={length} value={length}>
              {lengthText(length)}
            </option>
          ))}
        </select>
      </div>
      <Choosing {...shared} plan={plan} />
    </div>
  );
}

function Who({
  token,
  patient,
  onPick,
}: {
  token: string;
  patient: Patient | null;
  onPick: (patient: Patient | null) => void;
}) {
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const found = usePatientSearch(text, token);
  useGuard(found.error);
  if (patient)
    return (
      <div class="who-for">
        <p class="small">
          {[patient.phone, patient.email].filter(Boolean).join(", ")}
        </p>
        <button class="link" type="button" onClick={() => onPick(null)}>
          Someone else
        </button>
      </div>
    );
  if (adding)
    return (
      <NewPatient
        token={token}
        name={text}
        onDone={onPick}
        onLeave={() => setAdding(false)}
      />
    );
  return (
    <div class="field">
      <label for="new-patient">Patient</label>
      <input
        id="new-patient"
        type="search"
        value={text}
        autocomplete="off"
        autofocus
        placeholder="Name, email or phone"
        onInput={(event) => setText(event.currentTarget.value)}
      />
      <div role="status" class="reader">
        {found.data &&
          `${found.data.total} ${found.data.total === 1 ? "patient" : "patients"} found`}
      </div>
      {found.error ? <p class="wrong">{plainly(found.error)}</p> : null}
      {found.data && (
        <ul class="picks">
          {found.data.items.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => onPick(item)}>
                <b>{item.fullName}</b>
                <span>{item.email}</span>
              </button>
            </li>
          ))}
          {!found.data.items.length && !found.waiting && (
            <li class="quiet">Nobody matches “{found.q}”.</li>
          )}
        </ul>
      )}
      <button class="link" type="button" onClick={() => setAdding(true)}>
        Add a new patient
      </button>
    </div>
  );
}

/** The question being asked of the schedule, in words, next to the same thing on paper. */
function Choosing({
  placing,
  plan,
  doctors,
  narrow,
  date,
  today,
  glass,
  onDate,
  current,
}: Shared & { plan: Plan; current?: Visit }) {
  const { proposal, refusal, missed, saving, waiting, failed } = placing;
  const doctor = doctorOf(doctors, proposal?.doctorId ?? current?.doctorId);
  const zone = zoneOf(doctor);
  const same = !current || proposal?.doctorId === current.doctorId;
  const here = placing.targets.filter((target) => target.date === date);
  const any = placing.targets.length > 0;
  const needs = plan.kind === "new" && !plan.patient;
  const said = useRef<HTMLParagraphElement>(null);
  useGuard(failed, refusal?.error);
  return (
    <div class="choosing">
      {refusal && (
        <Refused placing={placing} current={current} doctors={doctors} />
      )}
      {failed ? (
        <Note bad alert title={plainly(failed)}>
          <button class="link" type="button" onClick={placing.retry}>
            Look for free times again
          </button>
        </Note>
      ) : null}
      {proposal && glass && <Loupe glass={glass} />}
      {proposal ? (
        <dl class="facts facts--proposed">
          <When
            label="Proposed"
            startAt={proposal.startAt}
            endAt={proposal.endAt}
            date={proposal.startAt}
            zone={zone}
            tone="proposed"
          />
          {(!same || plan.kind === "new") && doctor && (
            <div>
              <dt>Clinician</dt>
              <dd>
                {doctor.fullName}
                <span>
                  {doctor.specialty}, {doctor.location}
                </span>
              </dd>
            </div>
          )}
        </dl>
      ) : (
        !failed && (
          <p class="choosing__ask" ref={said} role="status">
            {waiting
              ? "Finding the free times"
              : missed
                ? `${lengthText(plan.length)} doesn’t fit at ${clock(Math.round(missed.from / 15) * 15)}. Try another place.`
                : !any
                  ? "Nothing of this length is free here. Try another day."
                  : narrow
                    ? "Choose a new time."
                    : plan.kind === "move"
                      ? "Drag the visit, choose a marked time, or use the arrow keys."
                      : "Choose a marked time on the schedule."}
          </p>
        )
      )}
      {narrow && (
        <div class="places">
          <div class="places__day">
            <button
              class="turner"
              type="button"
              aria-label="Previous day"
              disabled={date <= today}
              onClick={() => onDate(addDays(date, -1))}
            >
              <Left />
            </button>
            <p>{longDate(date)}</p>
            <button
              class="turner"
              type="button"
              aria-label="Next day"
              onClick={() => onDate(addDays(date, 1))}
            >
              <Right />
            </button>
          </div>
          {waiting ? (
            <Waiting>Finding the free times</Waiting>
          ) : here.length ? (
            placing.able
              .filter((item) =>
                here.some((target) => target.doctorId === item.id),
              )
              .map((item) => (
                <div class="places__who" key={item.id}>
                  <p class="small">{item.fullName}</p>
                  <div class="slots">
                    {here
                      .filter((target) => target.doctorId === item.id)
                      .map((target) => (
                        <button
                          key={target.startAt}
                          class="slot slot--place"
                          type="button"
                          aria-pressed={
                            proposal?.startAt === target.startAt &&
                            proposal.doctorId === target.doctorId
                          }
                          onClick={() => placing.propose(target)}
                        >
                          {clock(target.from).replace(/ [ap]m$/, "")}
                          <span class="reader">
                            {clock(target.from).slice(-3)}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              ))
          ) : (
            !failed && (
              <p class="quiet">Nothing of this length is free on this day.</p>
            )
          )}
        </div>
      )}
      {plan.kind === "move" &&
        !proposal &&
        mayTake(plan, doctors).length > 1 && (
          <p class="small">
            Only clinicians in{" "}
            {doctorOf(doctors, plan.visit.doctorId)?.specialty.toLowerCase()}{" "}
            are offered.
          </p>
        )}
      <div class="card__acts">
        <button
          class="act act--wide"
          type="button"
          data-save
          data-busy={saving || undefined}
          aria-disabled={!proposal || needs || undefined}
          onClick={() => proposal && !needs && void placing.save()}
        >
          {saving
            ? "Saving"
            : plan.kind === "move"
              ? "Save move"
              : needs && proposal
                ? "Choose a patient first"
                : "Book visit"}{" "}
          <Arrow />
        </button>
        <button
          class="link"
          type="button"
          disabled={saving}
          onClick={placing.clear}
        >
          {plan.kind === "move" ? "Keep original time" : "Leave it"}
        </button>
      </div>
    </div>
  );
}

function Refused({
  placing,
  current,
  doctors,
}: {
  placing: Placing;
  current?: Visit;
  doctors: Doctor[];
}) {
  const { trouble, at, error } = placing.refusal!;
  const plan = placing.plan;
  const zone = zoneOf(doctorOf(doctors, at?.doctorId));
  const time = at ? clock(wall(at.startAt, zone).minutes) : "That time";
  const kept = current
    ? `${current.patientName.split(" ")[0]}’s visit hasn’t moved.`
    : "Nothing was booked.";
  const stale =
    (trouble === "stale" || trouble === "unknown") &&
    current &&
    plan?.kind === "move";
  const what = stale ? changesBetween(plan.visit, current, doctors) : [];
  const use = (children: ComponentChildren) => <div>{children}</div>;
  if (stale && what.length) {
    const live = current.status === "Booked";
    return (
      <Note bad alert title="Someone else changed this visit first.">
        {use(
          <>
            The {what.join(" and ")} changed.{" "}
            {live
              ? `It is now ${interval(current.startAt!, current.endAt!, zoneOf(doctorOf(doctors, current.doctorId)))} on ${shortDate(spanOf(current, zoneOf(doctorOf(doctors, current.doctorId))).date)}. Your move wasn’t saved.`
              : `It is now ${WORDS[current.status].toLowerCase()}, so it can’t be moved.`}
          </>,
        )}
        <button
          class="link"
          type="button"
          onClick={() => (live ? placing.move(current) : placing.clear())}
        >
          {live ? "Move the current visit" : "Close"}
        </button>
      </Note>
    );
  }
  if (trouble === "taken")
    return (
      <Note bad alert title={`${time} has just been taken.`}>
        {use(<>{kept} The free times are up to date again.</>)}
        <Closest placing={placing} doctors={doctors} />
      </Note>
    );
  if (trouble === "hours")
    return (
      <Note bad alert title={`${time} is no longer in this clinician’s hours.`}>
        {use(kept)}
        <Closest placing={placing} doctors={doctors} />
      </Note>
    );
  if (trouble === "unknown")
    return (
      <Note bad alert title="The clinic didn’t answer.">
        {use(
          current ? (
            <>{kept} You can save it again.</>
          ) : (
            "It may already be booked. Asking again can’t book it twice."
          ),
        )}
      </Note>
    );
  return (
    <Note bad alert title={plainly(error)}>
      {use(kept)}
    </Note>
  );
}

/** The way on from a refusal: the free places nearest to the one that was wanted. */
function Closest({
  placing,
  doctors,
}: {
  placing: Placing;
  doctors: Doctor[];
}) {
  const at = placing.refusal!.at;
  if (!at || placing.waiting) return null;
  const near = placing.targets
    .filter(
      (target) =>
        target.date === at.date &&
        (target.doctorId !== at.doctorId || target.from !== at.from),
    )
    .sort(
      (a, b) =>
        Number(a.doctorId !== at.doctorId) -
          Number(b.doctorId !== at.doctorId) ||
        Math.abs(a.from - at.from) - Math.abs(b.from - at.from),
    )
    .slice(0, 3);
  if (!near.length) return null;
  return (
    <p class="closest">
      <span class="small">Closest free</span>
      {near.map((target) => (
        <button
          key={`${target.doctorId}:${target.startAt}`}
          type="button"
          onClick={() => placing.propose(target)}
        >
          {clock(target.from)}
          {target.doctorId !== at.doctorId && (
            <span class="small">
              {" "}
              {doctorOf(doctors, target.doctorId)?.fullName}
            </span>
          )}
        </button>
      ))}
    </p>
  );
}

export const dateField = (value: string, onDate: (date: string) => void) => (
  <label class="when-date">
    <span class="reader">Go to a date</span>
    <svg
      viewBox="0 0 16 16"
      width="17"
      height="17"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      aria-hidden="true"
    >
      <path d="M2 3.5h12v10H2zM2 6.5h12M5 1.5v3M11 1.5v3" />
    </svg>
    <input
      type="date"
      value={value}
      required
      onChange={(event) =>
        isDate(event.currentTarget.value) &&
        year(event.currentTarget.value) > "2000" &&
        onDate(event.currentTarget.value)
      }
    />
  </label>
);
