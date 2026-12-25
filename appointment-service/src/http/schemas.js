const { z } = require("zod");
const { ACTIONS, TARGET_TYPES } = require("../application/audit");
const { daysBetween, isTimeZone, parseLocalDate } = require("../domain/clinic-time");

const AUDIT_ACTIONS = Object.values(ACTIONS);
const AUDIT_TARGET_TYPES = Object.values(TARGET_TYPES);

const idParamsSchema = z
  .object({ id: z.coerce.number().int().positive() })
  .strict();
const appointmentStatusSchema = z.enum(["Booked", "Completed", "Cancelled"]);
const dateTimeSchema = z
  .union([z.string().datetime({ offset: true }), z.date()])
  .transform((value) => new Date(value).toISOString());
const appointmentRequestSchema = z
  .object({
    patientName: z.string().trim().min(2).max(120),
    specialist: z.string().trim().min(2).max(120),
    date: dateTimeSchema,
    status: appointmentStatusSchema.default("Booked"),
    notes: z.string().trim().max(2000).default(""),
  })
  .strict();
const appointmentResponseSchema = z
  .object({
    ...appointmentRequestSchema.shape,
    id: z.number().int().positive(),
    patientId: z.number().int().positive().nullable().optional(),
    doctorId: z.number().int().positive().nullable().optional(),
    startAt: dateTimeSchema.nullable().optional(),
    endAt: dateTimeSchema.nullable().optional(),
  })
  .strict();
// The admin client resubmits a rendered appointment while editing it. Its id is
// explicitly allowlisted for compatibility, then intentionally ignored by the
// service which always uses the route id for an update.
const schedulingRequestSchema = appointmentRequestSchema
  .extend({
    id: z.number().int().positive().optional(),
    patientId: z.number().int().positive().optional(),
    doctorId: z.number().int().positive().optional(),
    startAt: dateTimeSchema.optional(),
    endAt: dateTimeSchema.optional(),
  })
  .superRefine((appointment, context) => {
    const scheduleValues = [
      appointment.doctorId,
      appointment.startAt,
      appointment.endAt,
    ];
    if (
      scheduleValues.some((value) => value !== undefined) &&
      scheduleValues.some((value) => value === undefined)
    ) {
      context.addIssue({
        code: "custom",
        message: "doctorId, startAt and endAt must be supplied together",
        path: ["doctorId"],
      });
    }
    if (
      appointment.startAt &&
      appointment.endAt &&
      new Date(appointment.startAt) >= new Date(appointment.endAt)
    ) {
      context.addIssue({
        code: "custom",
        message: "endAt must be later than startAt",
        path: ["endAt"],
      });
    }
  });
const schedulingResponseSchema = appointmentResponseSchema;
const availabilitySlotSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
    endTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/),
  })
  .strict();
const APPOINTMENT_MAX_RANGE_DAYS = 366;
const appointmentListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    status: appointmentStatusSchema.optional(),
    doctorId: z.coerce.number().int().positive().optional(),
    q: z.string().trim().min(1).max(100).optional(),
    sort: z
      .enum(["scheduledAtAsc", "scheduledAtDesc"])
      .default("scheduledAtAsc"),
    from: dateTimeSchema.optional(),
    to: dateTimeSchema.optional(),
  })
  .strict()
  .superRefine((query, context) => {
    if (query.from && query.to && new Date(query.from) >= new Date(query.to)) {
      context.addIssue({
        code: "custom",
        message: "from must be earlier than to",
        path: ["from"],
      });
    }
    if (
      query.from &&
      query.to &&
      new Date(query.to) - new Date(query.from) >
        APPOINTMENT_MAX_RANGE_DAYS * 86400000
    ) {
      context.addIssue({
        code: "custom",
        message: `from and to must span at most ${APPOINTMENT_MAX_RANGE_DAYS} days`,
        path: ["to"],
      });
    }
  });
const doctorListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    specialty: z.string().trim().min(2).max(120).optional(),
    q: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(["nameAsc", "nameDesc"]).default("nameAsc"),
  })
  .strict();
const patientListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    q: z.string().trim().min(1).max(100).optional(),
    sort: z.enum(["nameAsc", "nameDesc"]).default("nameAsc"),
  })
  .strict();
const patientRequestSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((value) => value.toLowerCase()),
    phone: z.string().trim().max(40).default(""),
    dateOfBirth: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .or(z.literal(""))
      .default(""),
    notes: z.string().trim().max(2000).default(""),
  })
  .strict();
const patientResponseSchema = patientRequestSchema.extend({
  id: z.number().int().positive(),
});
const doctorRequestSchema = z
  .object({
    fullName: z.string().trim().min(2).max(120),
    specialty: z.string().trim().min(2).max(120),
    location: z.string().trim().min(2).max(160),
    availableDays: z
      .array(
        z.enum([
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
          "Sunday",
        ]),
      )
      .max(7)
      .default([]),
    notes: z.string().trim().max(2000).default(""),
  })
  .strict();
const doctorResponseSchema = doctorRequestSchema.extend({
  id: z.number().int().positive(),
  timeZone: z.string().max(64).default("UTC"),
});
// What anyone may see without signing in. Operational notes are written by staff for
// staff, so the public projection has no field for them.
const publicDoctorResponseSchema = doctorResponseSchema
  .omit({ notes: true })
  .strip();
const timeZoneSchema = z
  .string()
  .trim()
  .max(64)
  .refine(isTimeZone, { message: "must be an IANA time zone" });
const availabilityWriteQuerySchema = z
  .object({ timeZone: timeZoneSchema.optional() })
  .strict();
const OPENINGS_MAX_RANGE_DAYS = 42;
const localDateSchema = z
  .string()
  .refine((value) => parseLocalDate(value) !== null, {
    message: "must be a calendar date, YYYY-MM-DD",
  });
const durationSchema = z.coerce
  .number()
  .int()
  .min(15)
  .max(120)
  .refine((value) => value % 15 === 0, {
    message: "must be a multiple of 15 minutes",
  })
  .default(30);
const doctorOpeningsQuerySchema = z
  .object({
    from: localDateSchema.optional(),
    to: localDateSchema.optional(),
    duration: durationSchema,
    excludeAppointmentId: z.coerce.number().int().positive().optional(),
  })
  .strict()
  .superRefine((query, context) => {
    if (!query.to) return;
    const span = query.from ? daysBetween(query.from, query.to) : null;
    if (span === null || span < 0 || span >= OPENINGS_MAX_RANGE_DAYS) {
      context.addIssue({
        code: "custom",
        message: `to needs a from, and must be within ${OPENINGS_MAX_RANGE_DAYS} days of it`,
        path: ["to"],
      });
    }
  });
const nextOpeningsQuerySchema = z
  .object({
    doctorIds: z
      .string()
      .regex(/^[1-9]\d{0,8}(,[1-9]\d{0,8}){0,29}$/, "must be up to 30 comma-separated positive ids")
      .transform((value) => [...new Set(value.split(",").map(Number))]),
    duration: durationSchema,
    from: dateTimeSchema.optional(),
    perDoctor: z.coerce.number().int().min(1).max(12).default(3),
  })
  .strict();
const openingSchema = z.object({
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
});
const doctorOpeningsResponseSchema = z.object({
  doctorId: z.number().int().positive(),
  timeZone: z.string(),
  today: z.string(),
  durationMinutes: z.number().int(),
  cadenceMinutes: z.number().int(),
  hoursPublished: z.boolean(),
  days: z.array(
    z.object({
      date: z.string(),
      status: z.enum(["open", "full", "closed", "past"]),
      slots: z.array(openingSchema),
    }),
  ),
});
const nextOpeningsResponseSchema = z.array(
  z.object({
    doctorId: z.number().int().positive(),
    timeZone: z.string(),
    hoursPublished: z.boolean(),
    horizonDays: z.number().int(),
    next: z.array(openingSchema),
  }),
);
const statsResponseSchema = z.object({
  total: z.number().int().nonnegative(),
  booked: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
});
// Audit search accepts only exact-match filters drawn from the recorder's own
// vocabularies, a bounded page window, and a date range capped at 90 days. There is
// no free-text or wildcard filter, so a caller cannot widen a query into a scan.
const AUDIT_MAX_RANGE_DAYS = 90;
const auditSearchQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(200).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25),
    action: z.enum(AUDIT_ACTIONS).optional(),
    result: z.enum(["success", "failure", "denied"]).optional(),
    actor: z.string().trim().toLowerCase().min(3).max(320).optional(),
    targetType: z.enum(AUDIT_TARGET_TYPES).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
  })
  .refine(
    (query) =>
      !query.from || !query.to || new Date(query.from) < new Date(query.to),
    { message: "from must be earlier than to", path: ["from"] },
  )
  .refine(
    (query) =>
      !query.from ||
      !query.to ||
      new Date(query.to) - new Date(query.from) <=
        AUDIT_MAX_RANGE_DAYS * 86400000,
    {
      message: `from and to must span at most ${AUDIT_MAX_RANGE_DAYS} days`,
      path: ["to"],
    },
  );

const auditEventResponseSchema = z.object({
  id: z.number().int().positive(),
  occurredAt: z.string(),
  action: z.string().max(64),
  result: z.enum(["success", "failure", "denied"]),
  actor: z.string().max(320).nullable(),
  actorRole: z.enum(["patient", "doctor", "admin", "anonymous"]),
  targetType: z.string().max(64).nullable(),
  targetId: z.string().max(64).nullable(),
  correlationId: z.string().max(128).nullable(),
});

const loginRequestSchema = z
  .object({
    email: z.string().trim().email().max(254),
    password: z.string().min(8).max(256),
  })
  .strict();
const accountRoleSchema = z.enum(["patient", "doctor", "admin"]);
const loginResponseSchema = z.object({
  token: z.string().min(20),
  tokenType: z.literal("Bearer"),
  expiresIn: z.string(),
  user: z.object({ email: z.string().email(), role: accountRoleSchema }),
});
// A length-only rule accepts trivially repeated secrets. This remains friendly to
// passphrases, but rejects common defaults and single-character repetition before
// bcrypt work is scheduled.
const passwordSchema = z
  .string()
  .min(12)
  .max(256)
  .refine(
    (value) =>
      !/^(?:password|changeme|letmein|qwerty|admin|welcome)/i.test(
        value.trim(),
      ),
    { message: "password is too common" },
  )
  .refine((value) => !/(.)\1{5,}/.test(value), {
    message: "password must not contain six repeated characters",
  });
const registrationRequestSchema = patientRequestSchema
  .pick({ fullName: true, email: true, phone: true, dateOfBirth: true })
  .extend({ password: passwordSchema });

function validationMiddleware(schema, location) {
  return (req, res, next) => {
    const result = schema.safeParse(req[location]);
    if (result.success) {
      req.validated = { ...(req.validated || {}), [location]: result.data };
      return next();
    }
    const error = new Error("Request validation failed");
    error.statusCode = 400;
    error.code = "VALIDATION_ERROR";
    error.fields = Object.fromEntries(
      result.error.issues.map((issue) => [
        issue.path.join(".") || location,
        issue.message,
      ]),
    );
    return next(error);
  };
}

function sendValidated(res, schema, value, status = 200) {
  const result = schema.safeParse(value);
  if (!result.success) {
    const error = new Error("Response did not match the public API contract");
    error.code = "RESPONSE_CONTRACT_ERROR";
    error.statusCode = 500;
    throw error;
  }
  return res.status(status).json(result.data);
}

module.exports = {
  appointmentListQuerySchema,
  appointmentRequestSchema,
  appointmentResponseSchema,
  auditEventResponseSchema,
  auditSearchQuerySchema,
  availabilitySlotSchema,
  availabilityWriteQuerySchema,
  doctorListQuerySchema,
  doctorOpeningsQuerySchema,
  doctorOpeningsResponseSchema,
  doctorRequestSchema,
  doctorResponseSchema,
  idParamsSchema,
  loginRequestSchema,
  loginResponseSchema,
  nextOpeningsQuerySchema,
  nextOpeningsResponseSchema,
  passwordSchema,
  patientListQuerySchema,
  patientRequestSchema,
  patientResponseSchema,
  publicDoctorResponseSchema,
  registrationRequestSchema,
  schedulingRequestSchema,
  schedulingResponseSchema,
  sendValidated,
  statsResponseSchema,
  validationMiddleware,
};
