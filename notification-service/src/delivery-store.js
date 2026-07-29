function createDeliveryStore() {
  const deliveries = [];
  const deliveryByEventId = new Map();
  return {
    process(event, source, attempt) {
      if (!event?.id || !event?.payload) throw new Error("Event id and payload are required");
      const existing = deliveryByEventId.get(event.id);
      if (existing) return { duplicate: true, delivery: existing };
      // Events intentionally carry identifiers rather than patient names or notes, so
      // nothing recorded here needs to hold personal detail.
      const appointment = event.payload;
      const delivery = { id: deliveries.length + 1, eventId: event.id, correlationId: event.correlationId ?? null, appointmentId: appointment.appointmentId ?? appointment.id ?? null, patientId: appointment.patientId ?? null, doctorId: appointment.doctorId ?? null, specialist: appointment.specialist || "", status: appointment.status || "Booked", startAt: appointment.startAt ?? null, state: "delivered", attempt, deliveredAt: new Date().toISOString(), source };
      deliveries.push(delivery); deliveryByEventId.set(event.id, delivery);
      return { duplicate: false, delivery };
    },
    list: () => [...deliveries].reverse(),
    summary: () => ({ total: deliveries.length, delivered: deliveries.filter((delivery) => delivery.state === "delivered").length })
  };
}

module.exports = { createDeliveryStore };
