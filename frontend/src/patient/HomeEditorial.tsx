import { useEffect, useState } from "preact/hooks";
import type { Clinician, NextOpenings, Opening, Pagination } from "../lib/types";
import { CLINIC_ZONE, shortDate, timeOf, wallClock } from "../lib/time";
import { ClinicianPortrait } from "../shared/ClinicianPortrait";
import { ArrowRightIcon, SearchIcon } from "../shared/Icons";
import { ROOM_NOON } from "../lib/art";
import { humaneError } from "../lib/api";

interface DirectoryProps {
  api: ReturnType<typeof import("../lib/api").createApiClient>;
  onSelectClinician: (clinician: Clinician, initialOpening?: Opening) => void;
  onStartBooking: () => void;
}

export function HomeEditorial({ api, onSelectClinician, onStartBooking }: DirectoryProps) {
  const [query, setQuery] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [page, setPage] = useState(1);
  const [clinicians, setClinicians] = useState<Clinician[]>([]);
  const [allSpecialties, setAllSpecialties] = useState<string[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [openingsByDoctor, setOpeningsByDoctor] = useState<Record<number, NextOpenings>>({});
  const [openingsFailed, setOpeningsFailed] = useState(false);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryTick, setRetryTick] = useState(0);
  const [error, setError] = useState<{ message: string; requestId: string | null } | null>(null);

  // Load distinct specialties once from first page of directory
  useEffect(() => {
    const controller = new AbortController();
    api
      .listDoctors({ pageSize: 50, sort: "nameAsc" }, controller.signal)
      .then((res) => {
        const specs = Array.from(new Set(res.data.map((d) => d.specialty))).sort();
        setAllSpecialties(specs);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [api]);

  // Fetch filtered/paginated clinician directory + their real next openings
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setOpeningsFailed(false);
    const timer = window.setTimeout(() => {
      api
        .listDoctors({ page, pageSize: 8, q: query.trim() || undefined, specialty: specialty || undefined, sort: "nameAsc" }, controller.signal)
        .then(async (res) => {
          setClinicians(res.data);
          setPagination(res.pagination);
          if (res.data.length > 0) {
            const mei = res.data.find((c) => /mei chen/i.test(c.fullName));
            setActiveId((prev) => (prev && res.data.some((c) => c.id === prev) ? prev : (mei ?? res.data[0]).id));
            try {
              const nextRes = await api.nextOpenings({ doctorIds: res.data.map((c) => c.id), duration: 30, perDoctor: 3 }, controller.signal);
              const map: Record<number, NextOpenings> = {};
              for (const item of nextRes.data) map[item.doctorId] = item;
              setOpeningsByDoctor(map);
            } catch (openErr) {
              if ((openErr as Error)?.name !== "AbortError") setOpeningsFailed(true);
            }
          } else {
            setActiveId(null);
          }
          setLoading(false);
        })
        .catch((err) => {
          if ((err as Error)?.name === "AbortError") return;
          const info = humaneError(err);
          setError({ message: info.message, requestId: info.requestId });
          setLoading(false);
        });
    }, query ? 180 : 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [api, page, query, specialty, retryTick]);

  const activeClinician = clinicians.find((c) => c.id === activeId) ?? clinicians[0] ?? null;
  const activeOpenings = activeClinician ? openingsByDoctor[activeClinician.id] : null;

  return (
    <>
      <section id="our-team" class="editorial-section" aria-labelledby="team-heading">
        <div class="section-header">
          <div>
            <h2 id="team-heading" class="section-heading">
              Our <em>clinicians</em>
            </h2>
            <p class="section-sub">
              Every opening below is drawn live from Melbourne clinic hours. Select a practitioner to inspect their nearest free times.
            </p>
          </div>
          <button type="button" class="btn btn-secondary" onClick={onStartBooking}>
            Browse all times
            <ArrowRightIcon size={16} />
          </button>
        </div>

        <div class="directory-controls">
          <div class="directory-search">
            <label class="sr-only" for="clinician-search">
              Search clinicians by name, specialty or location
            </label>
            <SearchIcon size={17} />
            <input
              id="clinician-search"
              type="search"
              class="input"
              placeholder="Search clinician, specialty or clinic"
              value={query}
              onInput={(e) => {
                setQuery((e.currentTarget as HTMLInputElement).value);
                setPage(1);
              }}
            />
          </div>

          {allSpecialties.length > 0 && (
            <div class="specialty-chips" role="group" aria-label="Filter by specialty">
              <button
                type="button"
                class="chip"
                aria-pressed={specialty === ""}
                onClick={() => {
                  setSpecialty("");
                  setPage(1);
                }}
              >
                All specialties
              </button>
              {allSpecialties.map((spec) => (
                <button
                  key={spec}
                  type="button"
                  class="chip"
                  aria-pressed={specialty === spec}
                  onClick={() => {
                    setSpecialty(spec);
                    setPage(1);
                  }}
                >
                  {spec}
                </button>
              ))}
            </div>
          )}
        </div>

        {error && (
          <div class="notice notice-error" role="alert">
            <div>
              <strong>Could not load clinicians.</strong> {error.message}
              {error.requestId && <span class="notice-ref">Reference: {error.requestId}</span>}
            </div>
            <button type="button" class="btn btn-secondary btn-sm" onClick={() => setRetryTick((n) => n + 1)}>
              Try again
            </button>
          </div>
        )}

        {!error && loading && clinicians.length === 0 && (
          <p class="field-hint" role="status" aria-live="polite">
            Loading Melbourne clinicians and next openings…
          </p>
        )}

        {!error && !loading && clinicians.length === 0 && (
          <div class="empty-state">
            <h3>No clinicians match that filter</h3>
            <p>Try clearing the search term or switching back to all specialties.</p>
            <button
              type="button"
              class="btn btn-secondary"
              onClick={() => {
                setQuery("");
                setSpecialty("");
                setPage(1);
              }}
            >
              Show all clinicians
            </button>
          </div>
        )}

        {clinicians.length > 0 && (
          <div class="team-spread">
            {activeClinician && (
              <aside class="team-spotlight" aria-label="Selected clinician profile">
                <ClinicianPortrait fullName={activeClinician.fullName} size="editorial" />
                <div>
                  <h3 class="spotlight-name">{activeClinician.fullName}</h3>
                  <p class="spotlight-meta">
                    {activeClinician.specialty} · {activeClinician.location}
                  </p>
                  {activeClinician.availableDays.length > 0 && (
                    <p class="spotlight-meta">Usually consults: {activeClinician.availableDays.join(", ")}</p>
                  )}
                </div>

                <div>
                  <div class="field-hint" style={{ marginBottom: "6px" }}>
                    {activeOpenings
                      ? !activeOpenings.hoursPublished
                        ? "No weekly hours published yet."
                        : activeOpenings.next.length > 0
                          ? "Nearest 30-minute openings (Melbourne time):"
                          : `No free openings in the next ${activeOpenings.horizonDays} days.`
                      : openingsFailed
                        ? "Openings preview unavailable — select Choose a time to view live slots."
                        : "Checking nearest openings…"}
                  </div>
                  {activeOpenings && activeOpenings.next.length > 0 && (
                    <div class="spotlight-slots">
                      {activeOpenings.next.map((slot) => {
                        const wall = wallClock(slot.startAt, CLINIC_ZONE);
                        return (
                          <button
                            key={slot.startAt}
                            type="button"
                            class="quick-slot-btn tnum"
                            onClick={() => onSelectClinician(activeClinician, slot)}
                          >
                            {shortDate(wall.date)} · {timeOf(slot.startAt, CLINIC_ZONE)}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div>
                  <button type="button" class="btn btn-primary" onClick={() => onSelectClinician(activeClinician)}>
                    Choose a time with {activeClinician.fullName.replace(/^Dr\.?\s+/, "Dr ")}
                    <ArrowRightIcon size={16} />
                  </button>
                </div>
              </aside>
            )}

            <div>
              <ul class="clinician-index">
                {clinicians.map((clinician) => {
                  const info = openingsByDoctor[clinician.id];
                  const first = info?.next?.[0];
                  const nextText = !info
                    ? openingsFailed
                      ? "Openings unavailable right now"
                      : "Checking openings…"
                    : !info.hoursPublished
                      ? "No hours published"
                      : first
                        ? `Next: ${shortDate(wallClock(first.startAt, CLINIC_ZONE).date)} at ${timeOf(first.startAt, CLINIC_ZONE)}`
                        : "Fully booked this month";

                  return (
                    <li
                      key={clinician.id}
                      class="clinician-row"
                      data-active={activeClinician?.id === clinician.id ? "true" : "false"}
                      tabIndex={0}
                      aria-current={activeClinician?.id === clinician.id ? "true" : undefined}
                      onClick={() => setActiveId(clinician.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setActiveId(clinician.id);
                        }
                      }}
                    >
                      <ClinicianPortrait fullName={clinician.fullName} size="md" />
                      <div>
                        <h3 class="clinician-row-title">{clinician.fullName}</h3>
                        <p class="clinician-row-meta">
                          {clinician.specialty} · {clinician.location}
                        </p>
                        <p class="clinician-next-note tnum">{nextText}</p>
                      </div>
                      <div class="clinician-row-action">
                        <button
                          type="button"
                          class="btn btn-secondary btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectClinician(clinician);
                          }}
                        >
                          Choose time
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {pagination && pagination.totalPages > 1 && (
                <div class="pagination-bar">
                  <span class="tnum">
                    Page {pagination.page} of {pagination.totalPages} ({pagination.total} clinicians)
                  </span>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      type="button"
                      class="btn btn-secondary btn-sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      class="btn btn-secondary btn-sm"
                      disabled={page >= pagination.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      <section id="the-clinic" class="editorial-section" aria-labelledby="clinic-heading">
        <div class="clinic-passage">
          <div class="clinic-photo">
            <picture>
              <source type="image/avif" srcSet={ROOM_NOON.avifSet} sizes="(max-width: 960px) 100vw, 660px" />
              <source type="image/webp" srcSet={ROOM_NOON.webpSet} sizes="(max-width: 960px) 100vw, 660px" />
              <img src={ROOM_NOON.fallback} width={ROOM_NOON.width} height={ROOM_NOON.height} alt="Sunlit timber and travertine reception room at Harbour Clinic looking over Port Phillip Bay" loading="lazy" decoding="async" />
            </picture>
          </div>

          <div>
            <h2 id="clinic-heading" class="section-heading">
              A quiet room on <em>the bay.</em>
            </h2>
            <p class="section-sub" style={{ marginTop: "14px" }}>
              Harbour Health is a fictional Melbourne portfolio practice built to show calm, explicit appointment scheduling backed by real database concurrency guarantees.
            </p>

            <ul class="clinic-facts">
              <li>
                <span class="clinic-fact-label">Clinic clock</span>
                <span>Australia/Melbourne (AEST / AEDT), consistent regardless of where you open the site.</span>
              </li>
              <li>
                <span class="clinic-fact-label">Appointments</span>
                <span>15 to 120 minute visits on 15-minute boundaries, verified in a clinician-scoped transaction.</span>
              </li>
              <li>
                <span class="clinic-fact-label">Portfolio demo</span>
                <span>All clinicians, visits and records are synthetic. Please use fictional details if you register.</span>
              </li>
            </ul>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "14px", alignItems: "center" }}>
              <button type="button" class="btn btn-primary" onClick={onStartBooking}>
                Find a time
                <ArrowRightIcon size={16} />
              </button>
              <a href="/observatory.html" class="btn-link">
                Explore the Booking Observatory
              </a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
