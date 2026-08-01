const state = {
  token: sessionStorage.getItem("healthcare-admin-token"),
  email: sessionStorage.getItem("healthcare-admin-email"),
  appointments: [],
  doctors: [],
};
const $ = (s) => document.querySelector(s);
const apiBase =
  location.hostname === "localhost" ? "http://localhost:30007" : "/api";
const note = (target, text, tone = "") => {
  target.textContent = text;
  target.className = `notice ${tone}`;
  target.hidden = !text;
};
async function api(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${state.token}`,
      ...(options.headers || {}),
    },
  });
  const body =
    response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message || "Request failed");
  return body;
}
function show() {
  $("#auth").hidden = true;
  $("#app").hidden = false;
  $("#admin-email").textContent = state.email;
  refresh();
}
function statusRow(name, value) {
  return `<div><span>${name}</span><strong>${value}</strong></div>`;
}
async function refresh() {
  try {
    const [appointments, doctors, patients, health, cache, rate] =
      await Promise.all([
        api("/appointments?pageSize=100&sort=scheduledAtAsc"),
        api("/doctors?pageSize=100&sort=nameAsc"),
        api("/patients?pageSize=100&sort=nameAsc"),
        api("/health"),
        api("/cache/status"),
        api("/rate-limit/status"),
      ]);
    state.appointments = appointments;
    state.doctors = doctors;
    $("#metric-appointments").textContent = appointments.length;
    $("#metric-doctors").textContent = doctors.length;
    $("#metric-patients").textContent = patients.length;
    $("#metric-api").textContent = health.status;
    renderAppointments();
    $("#patient-rows").innerHTML =
      patients
        .map(
          (p) =>
            `<tr><td>${p.fullName}</td><td>${p.email}</td><td>${p.phone || "—"}</td><td>${p.dateOfBirth || "—"}</td></tr>`,
        )
        .join("") || '<tr><td colspan="4">No patients found.</td></tr>';
    const select = $("#availability-doctor");
    select.innerHTML = doctors
      .map((d) => `<option value="${d.id}">${d.fullName}</option>`)
      .join("");
    $("#operations").innerHTML =
      statusRow("API", health.database || health.status) +
      statusRow(
        "Redis cache",
        cache.enabled
          ? cache.connected
            ? "connected"
            : "degraded"
          : "disabled",
      ) +
      statusRow("Rate limiting", rate.enabled ? rate.lastDecision : "disabled");
  } catch (error) {
    note($("#notice"), error.message, "error");
  }
}
function renderAppointments() {
  const status = $("#status-filter").value;
  const query = $("#appointment-search").value.toLowerCase();
  const rows = state.appointments.filter(
    (a) =>
      (!status || a.status === status) &&
      `${a.patientName} ${a.specialist}`.toLowerCase().includes(query),
  );
  $("#appointment-rows").innerHTML =
    rows
      .map(
        (a) =>
          `<tr><td>${a.patientName}</td><td>${a.specialist}</td><td>${new Date(a.startAt || a.date).toLocaleString()}</td><td><span class="status ${a.status}">${a.status}</span></td><td><button class="button secondary" data-reschedule="${a.id}">Reschedule</button> ${a.status === "Booked" ? `<button class="button danger" data-cancel="${a.id}">Cancel</button>` : ""}</td></tr>`,
      )
      .join("") ||
    '<tr><td colspan="5">No appointments match the filter.</td></tr>';
  document.querySelectorAll("[data-reschedule]").forEach(
    (b) =>
      (b.onclick = () => {
        const a = state.appointments.find(
          (x) => x.id === Number(b.dataset.reschedule),
        );
        $("#reschedule-id").value = a.id;
        $("#reschedule-start").value = new Date(a.startAt || a.date)
          .toISOString()
          .slice(0, 16);
        $("#reschedule-form").hidden = false;
        $("#reschedule-start").focus();
      }),
  );
  document
    .querySelectorAll("[data-cancel]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          updateAppointment(b.dataset.cancel, { status: "Cancelled" })),
    );
}
async function updateAppointment(id, change) {
  const current = state.appointments.find((a) => a.id === Number(id));
  try {
    await api(`/appointments/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        ...current,
        ...change,
        date: change.startAt || current.startAt || current.date,
      }),
    });
    note($("#notice"), "Appointment updated.", "");
    $("#reschedule-form").hidden = true;
    refresh();
  } catch (error) {
    note($("#notice"), error.message, "error");
  }
}
$("#status-filter").onchange = renderAppointments;
$("#appointment-search").oninput = renderAppointments;
$("#cancel-reschedule").onclick = () => ($("#reschedule-form").hidden = true);
$("#reschedule-form").onsubmit = (e) => {
  e.preventDefault();
  const startAt = new Date($("#reschedule-start").value).toISOString();
  updateAppointment($("#reschedule-id").value, {
    startAt,
    endAt: new Date(
      new Date(startAt).getTime() +
        Number($("#reschedule-duration").value) * 60000,
    ).toISOString(),
    status: "Booked",
  });
};
$("#doctor-form").onsubmit = async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.currentTarget));
  data.availableDays = data.availableDays
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  try {
    await api("/doctors", { method: "POST", body: JSON.stringify(data) });
    e.currentTarget.reset();
    note($("#notice"), "Clinician added.");
    refresh();
  } catch (error) {
    note($("#notice"), error.message, "error");
  }
};
$("#availability-form").onsubmit = async (e) => {
  e.preventDefault();
  const slots = [
    {
      dayOfWeek: Number($("#availability-day").value),
      startTime: $("#availability-start").value,
      endTime: $("#availability-end").value,
    },
  ];
  try {
    await api(`/doctors/${$("#availability-doctor").value}/availability`, {
      method: "PUT",
      body: JSON.stringify(slots),
    });
    $("#availability-list").innerHTML = slots
      .map((s) =>
        statusRow(`Day ${s.dayOfWeek}`, `${s.startTime}–${s.endTime}`),
      )
      .join("");
    note($("#notice"), "Published availability replaced.");
  } catch (error) {
    note($("#notice"), error.message, "error");
  }
};
$("#refresh").onclick = refresh;
$("#sign-out").onclick = () => {
  sessionStorage.removeItem("healthcare-admin-token");
  sessionStorage.removeItem("healthcare-admin-email");
  location.reload();
};
$("#login").onsubmit = async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.currentTarget));
  try {
    const result = await api("/auth/login", {
      method: "POST",
      body: JSON.stringify(data),
    });
    if (result.user.role !== "admin")
      throw new Error(
        "This account is not authorized for the administrator workspace.",
      );
    state.token = result.token;
    state.email = result.user.email;
    sessionStorage.setItem("healthcare-admin-token", state.token);
    sessionStorage.setItem("healthcare-admin-email", state.email);
    show();
  } catch (error) {
    note($("#auth-notice"), error.message, "error");
  }
};
if (state.token && state.email) show();
