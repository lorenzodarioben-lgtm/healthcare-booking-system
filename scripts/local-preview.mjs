// Self-contained local preview & verification server for Harbour Health.
// Boots the real appointment-service Express app (using the exact same routes,
// validation, Melbourne clinic-time rules, openings service, idempotency, outbox,
// and audit recorder) paired with the built frontend/dist/ under Nginx-equivalent
// routing, security headers, strict /assets/ 404 handling, and same-origin /api/ proxy.
//
// Usage:
//   node scripts/local-preview.mjs [--port 30080] [--fixed-clock 2027-03-17T22:00:00Z]
//
// Optional environment variables for local verification sessions (never hardcoded):
//   LOCAL_ADMIN_EMAIL / LOCAL_ADMIN_PASSWORD  — creates an admin account in memory
//   LOCAL_PATIENT_EMAIL / LOCAL_PATIENT_PASSWORD / LOCAL_PATIENT_NAME — creates a patient account in memory
import http from "node:http";
import crypto from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const bcryptPath = join(root, "appointment-service/node_modules/bcryptjs");
if (!existsSync(bcryptPath)) {
  throw new Error(
    "appointment-service dependencies are missing. Run `npm --prefix appointment-service ci` first.",
  );
}
const bcrypt = require(bcryptPath);
const { createApp } = require(join(root, "appointment-service/src/app.js"));
const { createMemoryAuditStore } = require(
  join(root, "appointment-service/src/data/audit-store.js"),
);
const { createMemoryIdempotencyStore } = require(
  join(root, "appointment-service/src/data/idempotency-store.js"),
);
const { createMemoryOutbox } = require(
  join(root, "appointment-service/src/data/outbox.js"),
);
const {
  CLINIC_TIME_ZONE,
  addDays,
  fitsPublishedHours,
  instantsFor,
  wallClock,
  weekdayOf,
} = require(join(root, "appointment-service/src/domain/clinic-time.js"));
const { demoVisitsOn, seedDoctors } = require(
  join(root, "appointment-service/src/data/seed.js"),
);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function parseArg(name, fallback = null) {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  if (hit) return hit.slice(prefix.length);
  const idx = process.argv.indexOf(`--${name}`);
  const next = idx >= 0 ? process.argv[idx + 1] : undefined;
  return next && !next.startsWith("--") ? next : fallback;
}

export async function startLocalPreview({
  port = Number(parseArg("port", process.env.PORT || 30080)),
  fixedClockIso = parseArg("fixed-clock", process.env.FIXED_CLOCK || null),
  adminEmail = process.env.LOCAL_ADMIN_EMAIL || null,
  adminPassword = process.env.LOCAL_ADMIN_PASSWORD || null,
  patientEmail = process.env.LOCAL_PATIENT_EMAIL || null,
  patientPassword = process.env.LOCAL_PATIENT_PASSWORD || null,
  patientName = process.env.LOCAL_PATIENT_NAME || "Alex Morgan",
} = {}) {
  const nowFn = fixedClockIso
    ? () => Date.parse(fixedClockIso)
    : () => Date.now();
  const distDir = join(root, "frontend/dist");
  if (!existsSync(join(distDir, "index.html"))) {
    throw new Error(
      "frontend/dist/index.html not found. Run `npm --prefix frontend run build` first.",
    );
  }

  // Seed synthetic Melbourne clinicians & weekly windows matching src/data/seed.js
  const doctors = seedDoctors.map((doc, idx) => ({
    id: idx + 1,
    fullName: doc.details[0],
    specialty: doc.details[1],
    location: doc.details[2],
    availableDays: doc.details[3].split(","),
    notes: doc.details[4],
    timeZone: CLINIC_TIME_ZONE,
  }));
  const availabilityByDoctor = new Map(
    seedDoctors.map((doc, idx) => [
      idx + 1,
      doc.windows.map((w) => ({ ...w })),
    ]),
  );

  const patients = [
    {
      id: 1,
      fullName: "Jamie Clarke",
      email: "jamie.clarke@example.test",
      phone: "+61 400 000 101",
      dateOfBirth: "1988-05-12",
      notes: "Synthetic demo patient",
    },
    {
      id: 2,
      fullName: "Riley Singh",
      email: "riley.singh@example.test",
      phone: "+61 400 000 102",
      dateOfBirth: "1991-09-23",
      notes: "Synthetic demo patient",
    },
    {
      id: 3,
      fullName: "Emma Reid",
      email: "emma.reid@example.test",
      phone: "+61 400 000 103",
      dateOfBirth: "1985-11-04",
      notes: "Synthetic demo patient",
    },
    {
      id: 4,
      fullName: "Jordan Miles",
      email: "jordan.miles@example.test",
      phone: "+61 400 000 104",
      dateOfBirth: "1994-02-19",
      notes: "Synthetic demo patient",
    },
    {
      id: 5,
      fullName: "Casey Nguyen",
      email: "casey.nguyen@example.test",
      phone: "+61 400 000 105",
      dateOfBirth: "1990-07-30",
      notes: "Synthetic demo patient",
    },
    {
      id: 6,
      fullName: "Priya Raman",
      email: "priya.raman@example.test",
      phone: "+61 400 000 106",
      dateOfBirth: "1983-03-14",
      notes: "Synthetic demo patient",
    },
    {
      id: 7,
      fullName: "Tom Whitlock",
      email: "tom.whitlock@example.test",
      phone: "+61 400 000 107",
      dateOfBirth: "1979-12-08",
      notes: "Synthetic demo patient",
    },
    {
      id: 8,
      fullName: "Anneliese Featherstonehaugh-Oyelaran",
      email: "anneliese.fo@example.test",
      phone: "+61 400 000 108",
      dateOfBirth: "1993-06-27",
      notes: "Long surname layout check",
    },
  ];
  const users = [];
  const appointments = [];

  // Seed realistic synthetic fortnight relative to nowFn() while leaving Dr Mei Chen's 4:30 pm open
  const todayStr = wallClock(nowFn(), CLINIC_TIME_ZONE).date;
  for (let dIdx = 0; dIdx < seedDoctors.length; dIdx += 1) {
    const docSeed = seedDoctors[dIdx];
    const doc = doctors[dIdx];
    const wins = availabilityByDoctor.get(doc.id);
    for (let offset = -3; offset <= 10; offset += 1) {
      const date = addDays(todayStr, offset);
      if (!wins.some((w) => w.dayOfWeek === weekdayOf(date))) continue;
      for (const visit of demoVisitsOn(date, docSeed.key)) {
        const mins =
          Number(visit.time.slice(0, 2)) * 60 + Number(visit.time.slice(3, 5));
        const [start] = instantsFor(date, mins, doc.timeZone);
        if (start === undefined) continue;
        const end = start + visit.minutes * 60_000;
        if (!fitsPublishedHours(start, end, wins, doc.timeZone)) continue;
        const pat =
          patients.find((p) => p.email === visit.patient[1]) ?? patients[0];
        const status =
          end < nowFn()
            ? visit.time === "11:00"
              ? "Cancelled"
              : "Completed"
            : "Booked";
        appointments.push({
          id: appointments.length + 1,
          patientName: pat.fullName,
          specialist: doc.specialty,
          date: new Date(start).toISOString(),
          status,
          notes: "Synthetic demo visit",
          patientId: pat.id,
          doctorId: doc.id,
          startAt: new Date(start).toISOString(),
          endAt: new Date(end).toISOString(),
        });
      }
    }
  }

  if (adminEmail && adminPassword) {
    users.push({
      id: users.length + 1,
      email: adminEmail.toLowerCase(),
      passwordHash: await bcrypt.hash(adminPassword, 10),
      role: "admin",
      patientId: null,
    });
  }

  if (patientEmail && patientPassword) {
    const pat = {
      id: patients.length + 1,
      fullName: patientName,
      email: patientEmail.toLowerCase(),
      phone: "+61 400 000 199",
      dateOfBirth: "1991-03-18",
      notes: "Local demo patient",
    };
    patients.push(pat);
    users.push({
      id: users.length + 1,
      email: pat.email,
      passwordHash: await bcrypt.hash(patientPassword, 10),
      role: "patient",
      patientId: pat.id,
    });
  }

  let lockChain = Promise.resolve();
  const repositories = {
    users: {
      findByEmail: async (email) =>
        users.find((u) => u.email === email.toLowerCase()) || null,
      create: async (values) => {
        const row = { id: users.length + 1, ...values };
        users.push(row);
        return row;
      },
    },
    patients: {
      list: async () => patients,
      findById: async (id) => patients.find((p) => p.id === Number(id)) || null,
      create: async (values) => {
        if (patients.some((p) => p.email === values.email)) {
          const err = new Error("A patient with that email already exists");
          err.statusCode = 409;
          err.code = "PATIENT_EXISTS";
          throw err;
        }
        const row = { id: patients.length + 1, ...values };
        patients.push(row);
        return row;
      },
    },
    doctors: {
      list: async () => doctors,
      findById: async (id) => doctors.find((d) => d.id === Number(id)) || null,
      create: async (values) => {
        const row = {
          id: doctors.length + 1,
          timeZone: CLINIC_TIME_ZONE,
          ...values,
        };
        doctors.push(row);
        availabilityByDoctor.set(row.id, []);
        return row;
      },
    },
    availability: {
      listForDoctor: async (doctorId) =>
        availabilityByDoctor.get(Number(doctorId)) ?? [],
      replaceForDoctor: async (doctorId, slots, timeZone) => {
        const clean = slots.map((s) => ({ ...s }));
        availabilityByDoctor.set(Number(doctorId), clean);
        if (timeZone) {
          const doc = doctors.find((d) => d.id === Number(doctorId));
          if (doc) doc.timeZone = timeZone;
        }
        return clean;
      },
    },
    idempotency: createMemoryIdempotencyStore(),
    outbox: createMemoryOutbox(),
    audit: createMemoryAuditStore(),
    appointments: {
      list: async (query = {}) =>
        appointments.filter((a) => {
          if (query.status && a.status !== query.status) return false;
          if (query.doctorId && Number(a.doctorId) !== Number(query.doctorId))
            return false;
          if (query.from && new Date(a.endAt || a.date) <= new Date(query.from))
            return false;
          if (query.to && new Date(a.startAt || a.date) >= new Date(query.to))
            return false;
          return true;
        }),
      findById: async (id) =>
        appointments.find((a) => a.id === Number(id)) || null,
      busyBetween: async (doctorIds, from, to, excludeId) =>
        appointments.filter(
          (a) =>
            doctorIds.includes(Number(a.doctorId)) &&
            a.status !== "Cancelled" &&
            Number(a.id) !== Number(excludeId) &&
            a.startAt &&
            a.endAt &&
            new Date(a.startAt) < new Date(to) &&
            new Date(a.endAt) > new Date(from),
        ),
      hasConflict: async (doctorId, startAt, endAt, excludeId) =>
        appointments.some(
          (a) =>
            Number(a.id) !== Number(excludeId) &&
            a.status !== "Cancelled" &&
            Number(a.doctorId) === Number(doctorId) &&
            a.startAt < endAt &&
            a.endAt > startAt,
        ),
      create: async (values, buildEvent) => {
        let release;
        const wait = lockChain;
        lockChain = new Promise((r) => {
          release = r;
        });
        await wait;
        try {
          if (values.doctorId && values.startAt && values.endAt) {
            const clash = appointments.some(
              (a) =>
                a.status !== "Cancelled" &&
                Number(a.doctorId) === Number(values.doctorId) &&
                a.startAt < values.endAt &&
                a.endAt > values.startAt,
            );
            if (clash) {
              const err = new Error(
                "The doctor already has an appointment in that time range",
              );
              err.statusCode = 409;
              err.code = "APPOINTMENT_CONFLICT";
              throw err;
            }
          }
          const nextId =
            appointments.reduce(
              (max, row) => Math.max(max, Number(row.id) || 0),
              0,
            ) + 1;
          const created = { id: nextId, ...values };
          appointments.push(created);
          if (buildEvent)
            await repositories.outbox.recordWithin(null, buildEvent(created));
          return created;
        } finally {
          release();
        }
      },
      update: async (id, values) => {
        const row = appointments.find((a) => a.id === Number(id));
        if (!row || ["Cancelled", "Completed"].includes(row.status))
          return null;
        return Object.assign(row, values);
      },
      remove: async (id) => {
        const idx = appointments.findIndex((a) => a.id === Number(id));
        return idx >= 0 && Boolean(appointments.splice(idx, 1));
      },
      summary: async () => ({
        total: appointments.length,
        booked: appointments.filter((a) => a.status === "Booked").length,
        completed: appointments.filter((a) => a.status === "Completed").length,
        cancelled: appointments.filter((a) => a.status === "Cancelled").length,
      }),
    },
  };

  // Override Date.now inside openings when fixedClockIso is set
  const realDateNow = Date.now;
  if (fixedClockIso) {
    Date.now = nowFn;
  }

  const apiApp = createApp({
    config: {
      appName: "Harbour Health Local Preview",
      environment: "development",
      corsOrigin: `http://localhost:${port}`,
      trustProxy: false,
      logging: { enabled: false },
      redis: { enabled: false },
      rateLimit: { enabled: false },
      idempotency: { enabled: true, ttlSeconds: 86400 },
      rabbitmq: {
        enabled: false,
        url: "amqp://localhost:5672",
        exchange: "healthcare.events",
      },
      outbox: {
        batchSize: 20,
        maxAttempts: 5,
        retryBaseSeconds: 5,
        retryMaxSeconds: 300,
        pollSeconds: 15,
      },
      auth: {
        enabled: true,
        jwtSecret: crypto.randomBytes(32).toString("hex"),
        jwtTtl: "2h",
      },
    },
    repositories,
    database: { query: async () => ({}) },
  });

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", `http://localhost:${port}`);
    let pathname;
    try {
      pathname = decodeURIComponent(reqUrl.pathname);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Bad request");
    }

    // Same-origin /api/ proxy to Express app
    if (pathname.startsWith("/api/")) {
      req.url = req.url.replace(/^\/api/, "") || "/";
      if (!req.headers["x-request-id"])
        req.headers["x-request-id"] =
          `hb-${crypto.randomBytes(6).toString("hex")}`;
      return apiApp(req, res);
    }

    // Security headers mirroring frontend/nginx.conf
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), geolocation=(), microphone=()",
    );
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; font-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'",
    );

    if (pathname === "/admin" || pathname === "/admin/") {
      res.writeHead(302, { Location: "/admin.html" });
      return res.end();
    }
    if (pathname === "/observatory" || pathname === "/observatory/") {
      res.writeHead(302, { Location: "/observatory.html" });
      return res.end();
    }

    const cleanRel = normalize(pathname).replace(/^([/\\])+/, "");
    const candidate = join(distDir, cleanRel || "index.html");
    const isAsset =
      pathname.startsWith("/assets/") ||
      /\.(?:js|mjs|css|png|jpg|jpeg|webp|avif|svg|woff2|ico|map|json)$/i.test(
        pathname,
      );

    let filePath = null;
    if (
      (candidate === distDir || candidate.startsWith(`${distDir}${sep}`)) &&
      existsSync(candidate) &&
      statSync(candidate).isFile()
    ) {
      filePath = candidate;
    } else if (
      !isAsset &&
      pathname !== "/admin.html" &&
      pathname !== "/observatory.html"
    ) {
      filePath = join(distDir, "index.html");
    }

    if (!filePath) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }

    const ext = extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": pathname.startsWith("/assets/")
        ? "public, max-age=31536000, immutable"
        : "no-cache",
    });
    createReadStream(filePath).pipe(res);
  });

  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const actualPort = server.address().port;
  return {
    port: actualPort,
    baseUrl: `http://127.0.0.1:${actualPort}`,
    close: async () => {
      if (fixedClockIso) Date.now = realDateNow;
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const bootstrapAdmin = process.argv.includes("--bootstrap-local-admin");
  const adminEmail =
    process.env.LOCAL_ADMIN_EMAIL ||
    (bootstrapAdmin ? "ops.local@harbourhealth.example.test" : null);
  const adminPassword =
    process.env.LOCAL_ADMIN_PASSWORD ||
    (bootstrapAdmin
      ? `harbour-${crypto.randomBytes(6).toString("hex")}`
      : null);
  startLocalPreview({ adminEmail, adminPassword })
    .then(({ baseUrl }) => {
      console.log(`Harbour Health local preview running:`);
      console.log(`  Patient site:        ${baseUrl}/`);
      console.log(`  Staff operations:    ${baseUrl}/admin.html`);
      console.log(`  Booking Observatory: ${baseUrl}/observatory.html`);
      if (bootstrapAdmin && adminEmail && adminPassword) {
        console.log(`  Local admin account: ${adminEmail} / ${adminPassword}`);
      }
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
