// The day, said in a sentence. Every word is worked out from the visits and the hours the
// service returned, and every underlined phrase knows which stretch of the day it means.
import type { Doctor, Visit } from "../lib/api.ts";
import { clock } from "../lib/time.ts";
import {
  gaps,
  spanOf,
  tideOf,
  zoneOf,
  type Column,
  type Span,
  type Target,
} from "./desk.ts";

export interface Lane {
  doctor: Doctor;
  date: string;
  open: Span[];
  visits: { visit: Visit; span: Span }[];
  gone: { visit: Visit; span: Span }[];
}
/** The part of the day a phrase is about. Without a clinician it is everybody's. */
export interface Spot extends Span {
  doctorId?: number;
  visitId?: number;
  free?: boolean;
}
export type Phrase = string | { text: string; spot: Spot };

export function lanesOf(columns: Column[], visits: Visit[]): Lane[] {
  return columns.map((column) => {
    const mine = visits
      .filter((visit) => visit.doctorId === column.doctor.id)
      .map((visit) => ({ visit, span: spanOf(visit, zoneOf(column.doctor)) }))
      .filter(({ span }) => span.date === column.date)
      .sort((a, b) => a.span.from - b.span.from || a.visit.id - b.visit.id);
    return {
      doctor: column.doctor,
      date: column.date,
      open: column.open,
      visits: mine.filter((item) => item.visit.status !== "Cancelled"),
      gone: mine.filter((item) => item.visit.status === "Cancelled"),
    };
  });
}

/** What is still open, from a given minute on, in stretches of at least this length. */
export const roomIn = (lane: Lane, least: number, after = 0): Span[] =>
  gaps(
    lane.open
      .map((span) => ({ from: Math.max(span.from, after), to: span.to }))
      .filter((span) => span.to > span.from),
    lane.visits.map((item) => item.span),
    least,
  );

export const plain = (doctor: Doctor) => doctor.fullName.replace(/^Dr\s+/, "");
const COUNT = [
  "No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
];
export const counted = (n: number, one: string, many = `${one}s`) =>
  `${COUNT[n] ?? n} ${n === 1 ? one : many}`;

export function sentence(
  lanes: Lane[],
  when: "past" | "today" | "ahead",
  minutes: number,
): Phrase[] {
  const all = lanes
    .flatMap((lane) => lane.visits.map((item) => ({ ...item, lane })))
    .sort((a, b) => a.span.from - b.span.from);
  const inToday = lanes.filter((lane) => lane.open.length);
  if (!all.length && !inToday.length)
    return ["Nobody is in, and nothing is booked."];
  if (when === "past")
    return [`${counted(all.length, "visit was", "visits were")} in the book. This day has passed.`];

  const out: Phrase[] = [];
  const said = ({ visit, span, lane }: (typeof all)[number]): Phrase => ({
    text: `${visit.patientName} at ${clock(span.from)}`,
    spot: { ...span, doctorId: lane.doctor.id, visitId: visit.id },
  });
  const from = when === "today" ? Math.ceil((minutes + 1) / 15) * 15 : 0;
  if (when === "today") {
    const left = all.filter(
      (item) => item.visit.status === "Booked" && item.span.from > minutes,
    );
    const now = all.filter(
      (item) => item.span.from <= minutes && item.span.to > minutes,
    );
    if (now.length)
      out.push(
        {
          text: counted(now.length, "visit"),
          spot: {
            from: Math.min(...now.map((item) => item.span.from)),
            to: Math.max(...now.map((item) => item.span.to)),
            ...(now.length === 1 ? { doctorId: now[0].lane.doctor.id, visitId: now[0].visit.id } : {}),
          },
        },
        ` ${now.length === 1 ? "is" : "are"} on now. `,
      );
    if (left.length)
      out.push(
        `${now.length ? "Next is " : "Next in is "}`,
        said(left[0]),
        `, for ${plain(left[0].lane.doctor)}${left.length > 1 ? `, with ${left.length - 1} more after` : ""}. `,
      );
    else out.push(all.length ? "Nobody else is due today. " : "Nothing is booked today. ");
  } else if (all.length) {
    out.push(`${counted(all.length, "visit")}, starting with `, said(all[0]), ". ");
    const tide = tideOf(
      lanes.map((lane) => ({
        name: plain(lane.doctor),
        open: lane.open,
        taken: lane.visits.map((item) => item.span),
      })),
    );
    const most = tide.reduce((a, b) => (b.busy.length > a.busy.length ? b : a));
    if (most.busy.length > 1)
      out.push(
        "Busiest at ",
        {
          text: clock(most.from),
          spot: { from: most.from, to: most.from + 15 },
        },
        `, with ${(COUNT[most.busy.length] ?? String(most.busy.length)).toLowerCase()} at once. `,
      );
  } else out.push("Nothing is booked yet. ");

  const longest = lanes
    .flatMap((lane) => roomIn(lane, 15, from).map((span) => ({ ...span, lane })))
    .sort((a, b) => b.to - b.from - (a.to - a.from) || a.from - b.from)[0];
  if (longest)
    out.push(
      `The longest clear stretch${when === "today" ? " left" : ""} is `,
      {
        text: `${plain(longest.lane.doctor)}, ${clock(longest.from)} to ${clock(longest.to)}`,
        spot: {
          from: longest.from,
          to: longest.to,
          doctorId: longest.lane.doctor.id,
          free: true,
        },
      },
      ".",
    );
  else out.push("There is no room left.");
  return out;
}

/** The free places closest to where a visit is: same person first, then same day. */
export function nearestPlaces(
  targets: Target[],
  from: { doctorId: number; date: string; from: number },
  count: number,
): Target[] {
  const days = (date: string) =>
    Math.abs(Date.parse(date) - Date.parse(from.date)) / 86_400_000;
  const cost = (target: Target) =>
    Math.abs(target.from - from.from) +
    (target.doctorId === from.doctorId ? 0 : 75) +
    days(target.date) * 240;
  const out: Target[] = [];
  for (const target of targets.toSorted((a, b) => cost(a) - cost(b) || a.from - b.from)) {
    // Quarter hours in a row are one suggestion, not four.
    if (
      out.some(
        (item) =>
          item.date === target.date &&
          item.doctorId === target.doctorId &&
          Math.abs(item.from - target.from) < 45,
      )
    )
      continue;
    out.push(target);
    if (out.length === count) break;
  }
  return out;
}
