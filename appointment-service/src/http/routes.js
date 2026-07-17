const express = require("express");

function asyncRoute(handler) { return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next); }

function createRoutes({ appointmentService, directoryService, config, database }) {
  const router = express.Router();
  router.get("/live", (req, res) => res.json({ status: "alive", uptimeSeconds: process.uptime() }));
  router.get("/ready", asyncRoute(async (req, res) => { await database.query("SELECT 1"); res.json({ status: "ready", database: "connected" }); }));
  router.get("/health", asyncRoute(async (req, res) => { await database.query("SELECT 1"); res.json({ status: "OK", appName: config.appName, environment: config.environment, database: "connected" }); }));
  router.get("/appointments", asyncRoute(async (req, res) => res.json(await appointmentService.list())));
  router.get("/appointments/:id", asyncRoute(async (req, res) => res.json(await appointmentService.get(req.params.id))));
  router.post("/appointments", asyncRoute(async (req, res) => res.status(201).json(await appointmentService.create(req.body))));
  router.put("/appointments/:id", asyncRoute(async (req, res) => res.json(await appointmentService.update(req.params.id, req.body))));
  router.delete("/appointments/:id", asyncRoute(async (req, res) => { await appointmentService.remove(req.params.id); res.status(204).end(); }));
  router.get("/stats", asyncRoute(async (req, res) => res.json(await appointmentService.summary())));
  for (const resource of ["patients", "doctors"]) {
    const service = directoryService[resource];
    router.get(`/${resource}`, asyncRoute(async (req, res) => res.json(await service.list())));
    router.get(`/${resource}/:id`, asyncRoute(async (req, res) => res.json(await service.get(req.params.id))));
    router.post(`/${resource}`, asyncRoute(async (req, res) => res.status(201).json(await service.create(req.body))));
  }
  router.get("/specialists", asyncRoute(async (req, res) => res.json((await directoryService.doctors.list()).map((doctor) => ({ name: doctor.fullName, specialty: doctor.specialty, location: doctor.location, availableDays: doctor.availableDays })) )));
  return router;
}

module.exports = { createRoutes };
