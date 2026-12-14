# Safety, Limitations and Real-World Approvals

> This repository is a **digital simulation and planning demonstrator**. It is not an
> airworthiness artefact, an airspace clearance, a certified control station, or an
> operational logistics service.

---

## 1. Enforced safety invariants

These are implemented in code and verified by tests/UI smoke, not merely documented:

1. **No live command channel.** There is no MAVLink, DJI SDK, serial, radio or actuator
   integration. `SIM.liveFlightMode` is a compile-time `false`.
2. **Hard API gate.** `server/src/index.ts` rejects any request carrying
   `liveFlightMode: true`, `X-Live-Flight-Mode: true`, or `X-Simulation-Mode: false` with
   HTTP 403. The UI contains no control to enable it.
3. **Airspace is unknown.** `AIRSPACE_DISCLAIMER` is `UNKNOWN_UNVERIFIED`,
   `legalClearance: false`. Every state and page renders it as unverified. Unknown is never
   shown as cleared.
4. **Hubs and base are candidates.** The five operating nodes use real public-landmark
   coordinates but are labeled `SIMULATION CANDIDATE — NOT APPROVED FOR REAL FLIGHT`. Ground
   access, ownership, obstacle clearance, people density, power and legal permission are
   unverified.
5. **Finite fleet.** The mother carries at most 8 active children per batch. The engine
   contains 8 primary and 8 reserve child slots; nothing assumes unlimited aircraft.
6. **Finite energy and cargo.** Batteries have capacity, state of health, temperature,
   voltage and reserve. Assignment checks mass, dimensions, range, weather and reserve.
   Overweight or incompatible assignments are rejected.
7. **Mandatory early recovery.** Child reserve is 20% plus a hover-time margin; mother
   reserve is 18%. A reserve breach forces recovery evaluation and can trigger emergency
   handling; the simulator never invents a safe landing site.
8. **No live winch or parachute.** Winch releases are simulated and gated on attachment
   confirmation, ground contact and a clear exclusion zone. Parachute output always returns
   `hardwareDeploymentEnabled: false`; deployment is analysis only.
9. **No hidden failures.** Tests, smoke runs and the UI smoke write their real results.
   There is no "success" path that bypasses physics, reserve or safety checks.
10. **Determinism is auditable.** The seed, config and generated state hash to a SHA-256
    checksum. Identical inputs must produce an identical scenario id and checksum.

---

## 2. What the simulation does not prove

- It does **not** prove a route is legal, safe or conflict-free in real airspace.
- It does **not** prove a recovery hub is usable. Candidate coordinates are near public
  landmarks, not surveyed landing zones.
- It does **not** use manufacturer aircraft data. Mass, power, battery and performance
  values in `server/src/sim/physics.ts` are **engineering assumptions** for simulation.
- It does **not** model real wind fields, turbulence, GPS integrity, RF interference,
  traffic separation, emergency services, crowds, livestock, or third-party risk.
- It does **not** certify detect-and-avoid, redundancy, fail-safe behaviour or battery
  thermal runaway.
- It does **not** verify address accuracy: synthetic delivery nodes are seed-generated
  public-area points near OSM roads, not real customers or private addresses.
- It does **not** validate parachute hardware, canopy packing, trigger reliability, drift
  under real wind or landing injury risk. A `MARGINAL` or `ADEQUATE_FOR_EXPERIMENT` result is
  a physics calculation, not an approval.
- Terrain and building heights are planning-grade and must not be used for obstacle
  clearance.

---

## 3. Data limitations

| Layer | Source | Limitation |
| --- | --- | --- |
| Ward boundaries | OSM relations 19372376–19372380 | Planning-grade polygons; not an official survey or legal certificate. |
| Roads / water / coastline / buildings | OpenStreetMap, ODbL 1.0 | Positional accuracy varies; visualization and ground-risk context only. |
| Terrain | Open-Elevation public API | Coarse 20×20 grid; not obstacle-clearance data. |
| Airspace / geofence | **None bundled** | Unknown/unverified by design. |
| Aircraft performance | Engineering assumptions | Not manufacturer data or airworthiness evidence. |
| Demand / orders | Seeded synthetic generator | Not real customers, addresses or demand. |

Provenance is recorded in `data/geo/manifest.json`. Regenerate with `npm run geo:build`.

---

## 4. What would be required before any real flight

This is a non-exhaustive checklist for a real program. None of it exists in this repository.

### Regulatory and airspace

- [ ] UAS operator registration and remote-pilot licensing with the competent Vietnamese
      authority (Cục Hàng không Việt Nam / CAAV) and any applicable military/airspace
      coordination.
- [ ] Approved flight geography, geofence, altitude limits, corridors and contingency areas.
- [ ] Formal airspace authorization and NOTAM/coordination process for every operation.
- [ ] BVLOS / EVLOS approval if applicable, with detect-and-avoid and communication links.
- [ ] Privacy, noise, data-protection and community consultation approvals.

### Aircraft and hardware

- [ ] Manufacturer specifications, airworthiness/type acceptance, redundancy and fail-safe
      design.
- [ ] Validated battery management, thermal protection, reserve policy and state-of-health
      limits.
- [ ] Certified winch/parachute hardware with repacking schedules, trigger testing and
      independent safety review.
- [ ] Redundant navigation, geofencing, return-to-home, lost-link and termination systems.

### Ground and operations

- [ ] Landowner/authority agreements for the primary base and each recovery hub.
- [ ] Surveyed landing zones with obstacle, crowd, power and access assessment.
- [ ] Trained crews, operating manuals, checklists, maintenance program and incident
      response.
- [ ] Insurance, liability and emergency-services coordination.
- [ ] Security for cargo, aircraft and data; authenticated/authorized operations.

### Data and software

- [ ] Replace planning-grade GIS with authoritative survey/airspace datasets.
- [ ] Replace synthetic demand with consented real orders and verified addresses.
- [ ] Independent verification and validation (V&V) of the simulation and control software.
- [ ] Cybersecurity review, audit logging, access control and change management.
- [ ] Migration to the PostGIS production path with tested backup/restore and monitoring.

Until every relevant item is satisfied, this project must remain a simulation.

---

## 5. Demonstration rules

When showing the project:

- Keep the safety banner visible; do not hide the "SIMULATION ONLY" state.
- Use the phrase "simulation candidate" for hubs and the base.
- State clearly that airspace is unknown/unverified.
- Do not present KPIs as real service performance or cost guarantees.
- Do not imply that the winch or parachute page can deploy hardware.
- Report failed or partial items honestly; the final report separates them explicitly.

---

## 6. Incident and misuse reporting

This repository has no operational incident process because it has no operational use. If a
demonstration is mistaken for a live system, stop the demo, state that it is simulation-only,
and correct the record. Any request to add a live command channel should be treated as out of
scope and unsafe for this codebase.
