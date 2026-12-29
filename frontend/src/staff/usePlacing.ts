// Putting a visit somewhere: the same steps whether it is being moved or made. A
// proposal is only ever a proposal. The schedule changes when the service says so.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, type Doctor, type Patient, type Visit } from "../lib/api.ts";
import {
  intentFor,
  sendIntent,
  troubleOf,
  type Trouble,
} from "../lib/intent.ts";
import { useLoad } from "../ui/data.ts";
import { minutesLong, timeOf } from "../lib/time.ts";
import { snap, targetsOf, zoneOf, type Target } from "./desk.ts";

export type Plan =
  | { kind: "move"; visit: Visit; length: number }
  | { kind: "new"; patient: Patient | null; length: number; note: string };
/** A start someone pointed at before the free times had arrived. */
export interface Wish {
  doctorId: number;
  date: string;
  from: number;
}
export interface Refusal {
  trouble: Trouble;
  at: Target | null;
  error: unknown;
}
export interface Saved {
  visit: Visit;
  before: Visit | null;
  turn: number;
}

const memory = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
};

/** A visit stays within its own kind of care: any clinician of the same specialty. */
export function mayTake(plan: Plan, doctors: Doctor[]) {
  if (plan.kind === "new") return doctors;
  const own = doctors.find((doctor) => doctor.id === plan.visit.doctorId);
  return doctors.filter(
    (doctor) =>
      doctor.id === own?.id || (own && doctor.specialty === own.specialty),
  );
}

export function usePlacing({
  token,
  doctors,
  shown,
  from,
  to,
  onSaved,
  onChanged,
}: {
  token: string;
  doctors: Doctor[];
  shown: Doctor[];
  from: string;
  to: string;
  onSaved: (saved: Saved) => void;
  onChanged: (visit: Visit) => void;
}) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [proposal, setProposal] = useState<Target | null>(null);
  const [wish, setWish] = useState<Wish | null>(null);
  const [missed, setMissed] = useState<Wish | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [saving, setSaving] = useState(false);
  const store = useRef(memory());
  const turn = useRef(0);
  const live = useRef(true);
  useEffect(() => () => void (live.current = false), []);

  const able = useMemo(
    () =>
      plan
        ? mayTake(plan, doctors).filter((doctor) =>
            shown.some((item) => item.id === doctor.id),
          )
        : [],
    [plan, doctors, shown],
  );
  const exclude = plan?.kind === "move" ? plan.visit.id : undefined;
  const loaded = useLoad(
    plan && able.length
      ? `places:${able.map((doctor) => doctor.id)}:${from}:${to}:${plan.length}:${exclude}:${plan.kind === "move" ? plan.visit.version : 0}`
      : null,
    (signal) =>
      Promise.all(
        able.map((doctor) =>
          api.openings(
            doctor.id,
            { from, to, duration: plan!.length, excludeAppointmentId: exclude },
            token,
            signal,
          ),
        ),
      ),
  );
  const targets = useMemo(() => {
    const all = loaded.data ? targetsOf(loaded.data) : [];
    // Where it already is does not count as somewhere to go.
    return plan?.kind === "move"
      ? all.filter(
          (target) =>
            target.startAt !== plan.visit.startAt ||
            target.doctorId !== plan.visit.doctorId,
        )
      : all;
  }, [loaded.data, plan]);

  useEffect(() => {
    if (!loaded.data) return;
    if (wish) {
      const found = snap(targets, wish.doctorId, wish.date, wish.from, 8);
      setProposal(found);
      setMissed(found ? null : wish);
      setWish(null);
    } else if (
      proposal &&
      !targets.some(
        (target) =>
          target.startAt === proposal.startAt &&
          target.doctorId === proposal.doctorId,
      )
    )
      setProposal(null);
  }, [loaded.data, targets]);

  const clear = () => {
    setPlan(null);
    setProposal(null);
    setWish(null);
    setMissed(null);
    setRefusal(null);
  };
  const begin = (next: Plan, at: Wish | null = null) => {
    setPlan(next);
    setProposal(null);
    setMissed(null);
    setRefusal(null);
    setWish(at);
  };

  async function save() {
    if (!plan || !proposal || saving) return;
    if (plan.kind === "new" && !plan.patient) return;
    const target = proposal;
    setSaving(true);
    setRefusal(null);
    try {
      let visit: Visit;
      if (plan.kind === "move") {
        try {
          visit = await api.change(
            plan.visit.id,
            {
              version: plan.visit.version,
              doctorId: target.doctorId,
              startAt: target.startAt,
              endAt: target.endAt,
            },
            token,
          );
        } catch (error) {
          // No answer, or a copy that is out of date: the record itself settles it.
          if (!["unknown", "stale"].includes(troubleOf(error))) throw error;
          const now = await api.visit(plan.visit.id, token);
          if (
            now.startAt === target.startAt &&
            now.endAt === target.endAt &&
            now.doctorId === target.doctorId &&
            now.status === "Booked"
          )
            visit = now;
          else {
            if (live.current) onChanged(now);
            throw error;
          }
        }
      } else {
        const doctor = doctors.find((item) => item.id === target.doctorId)!;
        const patient = plan.patient!;
        const body = {
          patientName: patient.fullName,
          specialist: doctor.specialty,
          date: target.startAt,
          doctorId: doctor.id,
          startAt: target.startAt,
          endAt: target.endAt,
          patientId: patient.id,
          notes: plan.note.trim(),
        };
        const kept = store.current.getItem("harbour.intent");
        const old = kept ? JSON.parse(kept).body : null;
        if (
          old &&
          (old.patientId !== body.patientId || old.notes !== body.notes)
        )
          store.current.removeItem("harbour.intent");
        visit = (
          await sendIntent(intentFor(body, store.current), token, {
            store: store.current,
          })
        ).visit;
      }
      if (!live.current) return;
      turn.current += 1;
      onSaved({
        visit,
        before: plan.kind === "move" ? plan.visit : null,
        turn: turn.current,
      });
      clear();
    } catch (error) {
      if (!live.current) return;
      const trouble = troubleOf(error);
      setRefusal({ trouble, at: target, error });
      if (trouble === "taken" || trouble === "hours") {
        setProposal(null);
        loaded.reload();
      }
    } finally {
      if (live.current) setSaving(false);
    }
  }

  return {
    plan,
    proposal,
    targets,
    able,
    missed,
    refusal,
    saving,
    waiting: Boolean(plan) && loaded.loading,
    failed: plan ? loaded.error : null,
    retry: loaded.reload,
    move: (visit: Visit, at?: Wish) =>
      begin(
        {
          kind: "move",
          visit,
          length:
            visit.startAt && visit.endAt
              ? minutesLong(visit.startAt, visit.endAt)
              : 30,
        },
        at,
      ),
    make: (patient: Patient | null, at?: Wish, length = 30) =>
      begin({ kind: "new", patient, length, note: "" }, at),
    /** The same plan with different details. A new length asks again for free times. */
    revise(change: Partial<Plan>) {
      if (!plan || saving) return;
      if (change.length && proposal)
        setWish({
          doctorId: proposal.doctorId,
          date: proposal.date,
          from: proposal.from,
        });
      if (change.length) setProposal(null);
      setMissed(null);
      setPlan({ ...plan, ...change } as Plan);
    },
    propose(target: Target | null) {
      if (saving) return;
      setMissed(null);
      if (target) setRefusal(null);
      setProposal(target);
    },
    miss: setMissed,
    dismiss: () => setRefusal(null),
    clear: () => !saving && clear(),
    save,
  };
}
export type Placing = ReturnType<typeof usePlacing>;

export const whenOf = (target: Target, doctors: Doctor[]) =>
  timeOf(
    target.startAt,
    zoneOf(doctors.find((doctor) => doctor.id === target.doctorId)),
  );
