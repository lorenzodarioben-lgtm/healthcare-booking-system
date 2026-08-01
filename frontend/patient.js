const state = {
  token: sessionStorage.getItem("healthcare-token"),
  profile: JSON.parse(sessionStorage.getItem("healthcare-profile") || "null"),
  doctors: [],
  appointments: [],
  selectedDoctor: null,
};
const $ = (selector) => document.querySelector(selector);
const apiBase =
  location.hostname === "localhost" ? "http://localhost:30007" : "/api";
const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ],
  );
function notice(target, message, tone = "info") {
  target.textContent = message;
  target.className = `notice ${tone}`;
  target.hidden = !message;
}
async function api(path, options = {}) {
  const response = await fetch(`${apiBase}${path}`, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const body =
    response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      body?.error?.message || "The request could not be completed.",
    );
  return body;
}
function initials(value = "Patient") {
  return value
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}
function showApp() {
  $("#auth-view").hidden = true;
  $("#app-view").hidden = false;
  $("#patient-name").textContent = state.profile.fullName;
  $("#avatar").textContent = initials(state.profile.fullName);
  loadDashboard();
}
function showAuth() {
  $("#app-view").hidden = true;
  $("#auth-view").hidden = false;
}
function setAuth(token, profile) {
  state.token = token;
  state.profile = profile;
  sessionStorage.setItem("healthcare-token", token);
  sessionStorage.setItem("healthcare-profile", JSON.stringify(profile));
  showApp();
}
function switchAuth(mode) {
  const signingIn = mode === "sign-in";
  $("#sign-in-form").hidden = !signingIn;
  $("#register-form").hidden = signingIn;
  $("#sign-in-tab").setAttribute("aria-selected", String(signingIn));
  $("#register-tab").setAttribute("aria-selected", String(!signingIn));
  notice($("#auth-notice"), "");
}
$("#sign-in-tab").onclick = () => switchAuth("sign-in");
$("#register-tab").onclick = () => switchAuth("register");
$("#sign-in-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const result = await api("/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: $("#login-email").value,
        password: $("#login-password").value,
      }),
    });
    if (result.user.role !== "patient") {
      notice(
        $("#auth-notice"),
        "This account belongs to the separate administrator workspace.",
        "error",
      );
      return;
    }
    setAuth(result.token, {
      fullName: result.user.email.split("@")[0],
      email: result.user.email,
    });
  } catch (error) {
    notice($("#auth-notice"), error.message, "error");
  }
});
$("#register-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const profile = Object.fromEntries(form.entries());
  try {
    const result = await api("/auth/register", {
      method: "POST",
      body: JSON.stringify(profile),
    });
    setAuth(result.token, profile);
    notice(
      $("#app-notice"),
      "Your patient account is ready. You can now book care.",
      "success",
    );
  } catch (error) {
    notice($("#auth-notice"), error.message, "error");
  }
});
async function loadDashboard() {
  await Promise.all([loadDoctors(), loadAppointments()]).catch((error) =>
    notice($("#app-notice"), error.message, "error"),
  );
}
async function loadDoctors() {
  const doctors = await api("/doctors?pageSize=100&sort=nameAsc");
  state.doctors = doctors;
  renderDoctors();
  const select = $("#doctor-select");
  select.innerHTML = '<option value="">Choose a clinician</option>';
  doctors.forEach((doctor) => {
    const option = new Option(
      `${doctor.fullName} — ${doctor.specialty}`,
      doctor.id,
    );
    option.dataset.specialty = doctor.specialty;
    select.add(option);
  });
}
function renderDoctors() {
  const search = $("#doctor-search").value.toLowerCase();
  const doctors = state.doctors.filter((doctor) =>
    `${doctor.fullName} ${doctor.specialty} ${doctor.location}`
      .toLowerCase()
      .includes(search),
  );
  $("#doctor-list").innerHTML = doctors.length
    ? doctors
        .map(
          (doctor) =>
            `<article class="panel doctor"><div class="doctor-top"><span class="avatar" aria-hidden="true">${escapeHtml(initials(doctor.fullName))}</span><div><h3>${escapeHtml(doctor.fullName)}</h3><p>${escapeHtml(doctor.specialty)}</p></div></div><p>${escapeHtml(doctor.location)}</p><footer><span class="tag">${escapeHtml(doctor.availableDays.join(", ") || "Availability shown when booking")}</span><button class="button secondary" data-doctor="${Number(doctor.id)}" type="button">Choose</button></footer></article>`,
        )
        .join("")
    : '<p class="empty">No clinicians match that search.</p>';
  document.querySelectorAll("[data-doctor]").forEach(
    (button) =>
      (button.onclick = () => {
        $("#doctor-select").value = button.dataset.doctor;
        $("#doctor-select").dispatchEvent(new Event("change"));
        $("#book").scrollIntoView({ behavior: "smooth" });
      }),
  );
}
$("#doctor-search").addEventListener("input", renderDoctors);
$("#doctor-select").addEventListener("change", async () => {
  const id = Number($("#doctor-select").value);
  state.selectedDoctor = state.doctors.find((doctor) => doctor.id === id);
  $("#start-time").innerHTML = '<option value="">Choose a date first</option>';
  $("#availability-help").textContent = state.selectedDoctor
    ? `Availability is published for ${state.selectedDoctor.fullName}.`
    : "";
});
$("#booking-date").addEventListener("change", async () => {
  if (!state.selectedDoctor) return;
  try {
    const slots = await api(`/doctors/${state.selectedDoctor.id}/availability`);
    const day = new Date(`${$("#booking-date").value}T12:00:00`).getDay();
    const matching = slots.filter((slot) => slot.dayOfWeek === day);
    const select = $("#start-time");
    select.innerHTML = matching.length
      ? matching
          .map(
            (slot) =>
              `<option value="${slot.startTime.slice(0, 5)}">${slot.startTime.slice(0, 5)} – ${slot.endTime.slice(0, 5)}</option>`,
          )
          .join("")
      : '<option value="">No published availability on this day</option>';
    $("#availability-help").textContent = matching.length
      ? "Choose a start time within the displayed window."
      : "No availability is published for this day.";
  } catch (error) {
    $("#availability-help").textContent = error.message;
  }
});
$("#booking-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.selectedDoctor)
    return notice(
      $("#app-notice"),
      "Choose a doctor before requesting an appointment.",
      "error",
    );
  const date = $("#booking-date").value;
  const time = $("#start-time").value;
  const startAt = new Date(`${date}T${time}:00`).toISOString();
  const endAt = new Date(
    new Date(startAt).getTime() + Number($("#duration").value) * 60000,
  ).toISOString();
  try {
    await api("/appointments", {
      method: "POST",
      body: JSON.stringify({
        patientName: state.profile.fullName,
        specialist: state.selectedDoctor.specialty,
        date: startAt,
        doctorId: state.selectedDoctor.id,
        startAt,
        endAt,
        notes: $("#notes").value,
      }),
    });
    event.currentTarget.reset();
    $("#availability-help").textContent = "";
    notice(
      $("#app-notice"),
      "Your appointment request has been recorded.",
      "success",
    );
    loadAppointments();
  } catch (error) {
    notice($("#app-notice"), error.message, "error");
  }
});
async function loadAppointments() {
  const result = await api("/appointments?pageSize=100&sort=scheduledAtAsc");
  state.appointments = result.filter(
    (appointment) =>
      !state.profile?.fullName ||
      appointment.patientName === state.profile.fullName,
  );
  renderAppointments();
}
function appointmentMarkup(appointment, history = false) {
  const date = new Date(appointment.startAt || appointment.date);
  const status = String(appointment.status || "Booked").toLowerCase();
  return `<article class="appointment"><time class="date-tile" datetime="${date.toISOString()}"><span>${date.toLocaleString(undefined, { month: "short" })}</span>${date.getDate()}</time><div><strong>${escapeHtml(appointment.specialist)}</strong><p>${date.toLocaleString(undefined, { weekday: "long", hour: "numeric", minute: "2-digit" })}${appointment.notes ? ` · ${escapeHtml(appointment.notes)}` : ""}</p></div><div>${history ? `<button class="button danger" data-cancel="${Number(appointment.id)}" type="button">Cancel</button>` : `<span class="status ${escapeHtml(status)}">${escapeHtml(appointment.status)}</span>`}</div></article>`;
}
function renderAppointments() {
  const active = state.appointments.filter((item) => item.status === "Booked");
  $("#upcoming-list").innerHTML = active.length
    ? active
        .slice(0, 3)
        .map((item) => appointmentMarkup(item))
        .join("")
    : '<p class="empty">No upcoming appointments. Choose a clinician to get started.</p>';
  $("#history-list").innerHTML = state.appointments.length
    ? state.appointments
        .map((item) => appointmentMarkup(item, item.status === "Booked"))
        .join("")
    : '<p class="empty">Your appointment history will appear here.</p>';
  document
    .querySelectorAll("[data-cancel]")
    .forEach(
      (button) =>
        (button.onclick = () => cancelAppointment(button.dataset.cancel)),
    );
}
async function cancelAppointment(id) {
  const appointment = state.appointments.find(
    (item) => String(item.id) === String(id),
  );
  if (!appointment || !confirm("Cancel this appointment?")) return;
  try {
    await api(`/appointments/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        ...appointment,
        status: "Cancelled",
        date: appointment.startAt || appointment.date,
      }),
    });
    notice($("#app-notice"), "The appointment was cancelled.", "success");
    loadAppointments();
  } catch (error) {
    notice($("#app-notice"), error.message, "error");
  }
}
document
  .querySelectorAll("[data-scroll]")
  .forEach(
    (button) =>
      (button.onclick = () =>
        document
          .getElementById(button.dataset.scroll)
          .scrollIntoView({ behavior: "smooth" })),
  );
$("#refresh-appointments").onclick = loadAppointments;
$("#sign-out").onclick = () => {
  sessionStorage.clear();
  state.token = null;
  state.profile = null;
  showAuth();
};
if (state.token && state.profile) showApp();
