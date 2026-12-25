function createDeliveryStore({ maxDeliveries = 1000 } = {}) {
  const deliveries = [];
  const deliveryByEventId = new Map();
  let nextId = 1;
  return {
    process(event, source, attempt) {
      if (!event?.id || typeof event.id !== "string" || !event.payload || typeof event.payload !== "object" || Array.isArray(event.payload)) {
        const error = new Error("Event id and payload object are required");
        error.statusCode = 400;
        error.code = "VALIDATION_ERROR";
        throw error;
      }
      const existing = deliveryByEventId.get(event.id);
      if (existing) return { duplicate: true, delivery: existing };
      // Events intentionally carry identifiers rather than patient names or notes, so
      // nothing recorded here needs to hold personal detail.
      const appointment = event.payload;
      const delivery = { id: nextId++, eventId: event.id, correlationId: event.correlationId ?? null, appointmentId: appointment.appointmentId ?? appointment.id ?? null, patientId: appointment.patientId ?? null, doctorId: appointment.doctorId ?? null, specialist: appointment.specialist || "", status: appointment.status || "Booked", startAt: appointment.startAt ?? null, state: "delivered", attempt, deliveredAt: new Date().toISOString(), source };
      deliveries.push(delivery);
      deliveryByEventId.set(event.id, delivery);
      if (deliveries.length > maxDeliveries) {
        const evicted = deliveries.splice(0, deliveries.length - maxDeliveries);
        for (const item of evicted) deliveryByEventId.delete(item.eventId);
      }
      return { duplicate: false, delivery };
    },
    list: () => [...deliveries].reverse(),
    summary: () => ({ total: deliveries.length, delivered: deliveries.filter((delivery) => delivery.state === "delivered").length })
  };
}

module.exports = { createDeliveryStore };
