import { BAY_PRINT } from "../lib/art";
import { downloadVisitIcs } from "../lib/ics";
import { CLINIC_ZONE, passDate, rangeLabel, wallClock } from "../lib/time";
import type { Clinician, Visit } from "../lib/types";
import { CheckIcon } from "../shared/Icons";

export function AppointmentPass({
  visit,
  clinician,
  justConfirmed = false,
  onManage,
  onAfterExport
}: {
  visit: Visit;
  clinician?: Clinician | null;
  justConfirmed?: boolean;
  onManage?: () => void;
  onAfterExport?: () => void;
}) {
  const start = visit.startAt || visit.date;
  const end = visit.endAt || new Date(Date.parse(start) + 30 * 60_000).toISOString();
  const wall = wallClock(start, CLINIC_ZONE);
  const statusText = visit.status === "Booked" ? "Confirmed" : visit.status;

  return (
    <article
      class="appointment-pass"
      data-just-confirmed={justConfirmed ? "true" : "false"}
      aria-label={`Appointment pass for ${passDate(wall.date)} at ${rangeLabel(start, end, CLINIC_ZONE)}`}
    >
      <div class="pass-body">
        <div>
          <div class="pass-top-row">
            <span>{justConfirmed ? "Appointment confirmed" : "Next appointment"}</span>
            <span class="pass-confirmed-badge">
              <CheckIcon size={16} />
              {statusText}
            </span>
          </div>

          <h2 class="pass-date" style={{ marginTop: "18px" }}>
            {passDate(wall.date)}
          </h2>
          <p class="pass-time tnum">{rangeLabel(start, end, CLINIC_ZONE)}</p>
          <p class="pass-clinician">
            {clinician ? `${clinician.fullName} · ${clinician.specialty}` : visit.specialist}
            {clinician?.location ? ` · ${clinician.location}` : " · Harbour Clinic"}
          </p>
          <p class="field-hint" style={{ color: "rgba(250, 248, 241, 0.72)", marginTop: "6px" }}>
            Melbourne time · Visit #{visit.id}
          </p>
        </div>

        <div class="pass-actions">
          {onManage && visit.status === "Booked" && (
            <button type="button" class="pass-btn-outline" onClick={onManage}>
              Manage visit
            </button>
          )}
          <button
            type="button"
            class="pass-link"
            onClick={() => {
              downloadVisitIcs(visit, clinician);
              onAfterExport?.();
            }}
          >
            Add to calendar
          </button>
          <button type="button" class="pass-link" onClick={() => window.print()}>
            Print pass
          </button>
        </div>
      </div>

      <div class="pass-art" aria-hidden="true">
        <picture>
          <source type="image/avif" srcSet={BAY_PRINT.avifSet} sizes="(max-width: 960px) 100vw, 680px" />
          <source type="image/webp" srcSet={BAY_PRINT.webpSet} sizes="(max-width: 960px) 100vw, 680px" />
          <img src={BAY_PRINT.fallback} width={BAY_PRINT.width} height={BAY_PRINT.height} alt="" decoding="async" />
        </picture>
      </div>
    </article>
  );
}
