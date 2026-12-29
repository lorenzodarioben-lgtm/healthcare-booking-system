import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api } from "../lib/api.ts";
import { CLINIC_ZONE, longDate, shortDate, timeOf, wall } from "../lib/time.ts";
import { useClinicians, useLoad } from "../ui/data.ts";
import { Dialog } from "../ui/Dialog.tsx";
import { readDate, zoneOf } from "./desk.ts";
import { WORDS } from "./Grid.tsx";
import { useSettled } from "./useDesk.ts";

interface Item {
  key: string;
  group: string;
  title: string;
  detail: string;
  to: string;
}
const PLACES: [string, string, string][] = [
  ["/admin", "Schedule", "today day calendar"],
  ["/admin?view=week", "Week view", "schedule calendar"],
  ["/admin?new=1", "New visit", "book appointment"],
  ["/admin/people", "Patients", "people directory"],
  ["/admin/people?new=1", "Add a patient", "new"],
  ["/admin/clinicians", "Clinicians and hours", "doctors availability"],
  ["/admin/activity", "Activity", "audit log"],
  ["/admin/health", "Service", "health status"],
];

/** Find anything at the desk. It appears at once and never animates: it is a reflex. */
export function Palette({
  token,
  here,
  onClose,
  onGo,
}: {
  token: string;
  here: URLSearchParams;
  onClose: () => void;
  onGo: (to: string) => void;
}) {
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const q = useSettled(text, 220);
  const team = useClinicians().data ?? [];
  const today = wall(Date.now(), CLINIC_ZONE).date;
  const found = useLoad(
    q.length >= 2 ? `find:${q}` : null,
    async (signal) => {
      const [visits, patients] = await Promise.all([
        api.visits(
          {
            q,
            from: new Date(Date.now() - 86_400_000).toISOString(),
            sort: "scheduledAtAsc",
            pageSize: 6,
          },
          token,
          signal,
        ),
        api.patients({ q, pageSize: 5 }, token, signal),
      ]);
      return { visits: visits.items, patients: patients.items };
    },
    { keep: true },
  );
  const items = useMemo<Item[]>(() => {
    const said = text.trim().toLowerCase();
    const has = (words: string) =>
      said.split(/\s+/).every((word) => words.toLowerCase().includes(word));
    const date = readDate(said, today);
    const keep = (to: string) => {
      const next = new URLSearchParams(here);
      ["visit", "for", "new"].forEach((name) => next.delete(name));
      next.set("date", to);
      return `/admin?${next}`;
    };
    const out: Item[] = [];
    if (date)
      out.push({
        key: "date",
        group: "Go to",
        title: longDate(date),
        detail: date.slice(0, 4),
        to: keep(date),
      });
    for (const [to, title, words] of PLACES)
      if (!said || has(`${title} ${words}`))
        out.push({ key: to, group: "Go to", title, detail: "", to });
    if (said.length >= 2) {
      for (const doctor of team)
        if (has(`${doctor.fullName} ${doctor.specialty}`))
          out.push({
            key: `d${doctor.id}`,
            group: "Clinicians",
            title: doctor.fullName,
            detail: doctor.specialty,
            to: `/admin?who=${doctor.id}&view=week`,
          });
      for (const visit of found.data?.visits ?? []) {
        const zone = zoneOf(
          team.find((doctor) => doctor.id === visit.doctorId),
        );
        const start = visit.startAt ?? visit.date;
        const day = wall(start, zone).date;
        out.push({
          key: `v${visit.id}`,
          group: "Visits from today",
          title: visit.patientName,
          detail: `${shortDate(day)}, ${timeOf(start, zone)}${visit.status === "Booked" ? "" : `, ${WORDS[visit.status].toLowerCase()}`}`,
          to: `/admin?date=${day}&visit=${visit.id}`,
        });
      }
      for (const patient of found.data?.patients ?? [])
        out.push({
          key: `p${patient.id}`,
          group: "Patients",
          title: patient.fullName,
          detail: patient.email,
          to: `/admin/people?q=${encodeURIComponent(patient.fullName)}&id=${patient.id}`,
        });
    }
    return out;
  }, [text, found.data, team, today]);
  useEffect(() => setAt(0), [text]);
  const index = Math.min(at, items.length - 1);
  useEffect(
    () =>
      list.current
        ?.querySelector('[aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest" }),
    [index],
  );
  const looking =
    text.trim().length >= 2 && (q !== text.trim() || found.loading);
  const keys = (event: KeyboardEvent) => {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (by && items.length) {
      event.preventDefault();
      setAt((index + by + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (items[index]) onGo(items[index].to);
    }
  };
  return (
    <Dialog title="Find" kind="find" onClose={onClose}>
      <input
        class="find"
        type="text"
        autofocus
        autocomplete="off"
        spellcheck={false}
        placeholder="A patient, a visit, a clinician or a day"
        value={text}
        role="combobox"
        aria-label="Find a patient, visit, clinician or day"
        aria-expanded="true"
        aria-controls="find-list"
        aria-activedescendant={items[index] ? `find-${index}` : undefined}
        onInput={(event) => setText(event.currentTarget.value)}
        onKeyDown={keys}
      />
      <ul
        class="finds"
        id="find-list"
        role="listbox"
        aria-label="Results"
        ref={list}
        data-waiting={looking || undefined}
      >
        {items.map((item, position) => (
          <li key={item.key} role="presentation">
            {items[position - 1]?.group !== item.group && (
              <p role="presentation">{item.group}</p>
            )}
            <div
              role="option"
              id={`find-${position}`}
              aria-selected={position === index}
              onPointerMove={() => position !== index && setAt(position)}
              onClick={() => onGo(item.to)}
            >
              <b>{item.title}</b>
              <span>{item.detail}</span>
            </div>
          </li>
        ))}
      </ul>
      {!items.length && (
        <p class="finds__none">
          {looking
            ? "Looking"
            : found.error
              ? "The search didn’t answer. Try again."
              : `Nothing matches “${text.trim()}”.`}
        </p>
      )}
      <p class="reader" role="status">
        {!looking && text ? `${items.length} results` : ""}
      </p>
    </Dialog>
  );
}
