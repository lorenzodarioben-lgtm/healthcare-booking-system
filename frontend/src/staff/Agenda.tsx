import type { Doctor, Visit } from "../lib/api.ts";
import { clock, clockParts, wall } from "../lib/time.ts";
import { Check, Figures, Portrait } from "../ui/atoms.tsx";
import { gaps, lengthText, spanOf, zoneOf, type Column } from "./desk.ts";
import { WORDS } from "./Grid.tsx";
import type { Wish } from "./usePlacing.ts";

/** The same day as a list, for a narrow screen. Free time is part of the day too. */
export function Agenda({
  columns,
  doctors,
  visits,
  who,
  today,
  now,
  chosen,
  loaded,
  onWho,
  onChoose,
  onFree,
}: {
  columns: Column[];
  doctors: Doctor[];
  visits: Visit[];
  who: number | null;
  today: string;
  now: number;
  chosen: Visit | null;
  loaded: boolean;
  onWho: (id: number | null) => void;
  onChoose: (visit: Visit) => void;
  onFree: (at: Wish) => void;
}) {
  const column = who ? columns.find((item) => item.doctor.id === who) : null;
  const items = columns
    .flatMap((item) =>
      visits
        .filter((visit) => visit.doctorId === item.doctor.id)
        .map((visit) => ({
          visit,
          doctor: item.doctor,
          span: spanOf(visit, zoneOf(item.doctor)),
        }))
        .filter(({ span }) => span.date === item.date),
    )
    .sort(
      (a, b) =>
        a.span.from - b.span.from ||
        a.doctor.fullName.localeCompare(b.doctor.fullName),
    );
  const minutes =
    columns[0]?.date === today ? wall(now, zoneOf(column?.doctor)).minutes : -1;
  const free =
    column && column.date >= today
      ? gaps(
          column.open,
          items
            .filter((item) => item.visit.status !== "Cancelled")
            .map((item) => item.span),
        )
          .map((gap) => ({
            from:
              column.date === today
                ? Math.max(gap.from, Math.ceil((minutes + 1) / 15) * 15)
                : gap.from,
            to: gap.to,
          }))
          .filter((gap) => gap.to - gap.from >= 15)
      : [];
  const rows = [
    ...items.map((item) => ({ at: item.span.from, item, gap: null })),
    ...free.map((gap) => ({ at: gap.from, item: null, gap })),
  ].sort((a, b) => a.at - b.at);
  return (
    <div class="agenda">
      <div class="faces" role="group" aria-label="Clinician">
        <button type="button" aria-pressed={!who} onClick={() => onWho(null)}>
          <span class="portrait portrait--small faces__all" aria-hidden="true">
            <i>All</i>
          </span>
          <span class="reader">Everyone</span>
        </button>
        {doctors.map((doctor) => (
          <button
            key={doctor.id}
            type="button"
            aria-pressed={who === doctor.id}
            onClick={() => onWho(doctor.id)}
          >
            <Portrait doctor={doctor} small />
            <span class="reader">{doctor.fullName}</span>
          </button>
        ))}
      </div>
      <p class="agenda__who">
        <b>{column ? column.doctor.fullName : "Everyone"}</b>
        <span>
          {column
            ? `${column.doctor.specialty}, ${column.doctor.location}`
            : loaded
              ? `${items.filter((item) => item.visit.status !== "Cancelled").length} visits`
              : ""}
        </span>
      </p>
      <ol class="agenda__list" aria-busy={!loaded}>
        {rows.map(({ item, gap, at }, index) => {
          const past = minutes >= 0 && minutes > (item?.span.to ?? gap!.to);
          const marker =
            minutes >= 0 &&
            minutes >= at &&
            !(rows[index + 1] && rows[index + 1].at <= minutes);
          const { digits, half } = clockParts(at);
          return (
            <li
              key={item ? item.visit.id : `free${at}`}
              data-past={past || undefined}
              data-now={marker || undefined}
            >
              <span class="agenda__time">
                <b class="sign time">
                  <Figures>{digits}</Figures>
                </b>{" "}
                <i>{half}</i>
              </span>
              {item ? (
                <button
                  class="entry"
                  type="button"
                  data-visit={item.visit.id}
                  data-status={item.visit.status}
                  data-tone={item.doctor.id % 6}
                  aria-pressed={chosen?.id === item.visit.id}
                  onClick={() => onChoose(item.visit)}
                >
                  <b>
                    {item.visit.status === "Completed" && <Check />}
                    {item.visit.patientName}
                  </b>
                  <span>
                    {lengthText(item.span.to - item.span.from)}
                    {!who && `, ${item.doctor.fullName}`}
                    {item.visit.status !== "Booked" &&
                      `, ${WORDS[item.visit.status].toLowerCase()}`}
                  </span>
                </button>
              ) : (
                <button
                  class="entry entry--free"
                  type="button"
                  onClick={() =>
                    onFree({
                      doctorId: column!.doctor.id,
                      date: column!.date,
                      from: gap!.from,
                    })
                  }
                  aria-label={`Book from ${clock(gap!.from)}, ${lengthText(gap!.to - gap!.from)} free`}
                >
                  {lengthText(gap!.to - gap!.from)} free
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {loaded && !rows.length && (
        <p class="agenda__none">
          {column && !column.open.length
            ? `${column.doctor.fullName} isn’t in on this day.`
            : "No visits on this day."}
        </p>
      )}
    </div>
  );
}
