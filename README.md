# Orbital Cislunar Route Navigator

Interactive educational route planning and visualization for Earth-orbit and
Earth-Moon concepts.

This is a CesiumJS and Astro educational MVP. It is not mission-control software.
The ISS route now begins at a selected launch site with a numerical staged ascent
and continues with a preliminary analytical orbit-to-orbit transfer. The Moon
route remains a conceptual visualization.

## Project goal

The long-term goal is a "Google Maps for space": a user chooses a destination,
such as the ISS, Tiangong, an orbit, or a lunar surface location, and the app
suggests possible routes. Routes should eventually compare travel time, distance,
delta-v, propellant use, acceleration, and other mission constraints using
clearly documented physics models.

The July 2026 goal is deliberately smaller: deliver an educational ISS-route MVP
that replaces one mock Earth-orbit path with a calculated, clearly labeled
preliminary route. It will not be launch guidance or a docking-quality trajectory.

## Current state

- The Astro application, Cesium globe, route controls, launch-site data, route
  panels, and assumptions/performance UI are in place.
- The route model includes departure time, reference frame, position, velocity,
  mission legs, metrics, dynamics-model metadata, and explicit assumptions.
- The ISS position, inertial velocity, and orbit use CelesTrak OMM data propagated
  to the route time with SGP4. The deployment refreshes the OMM snapshot every two
  hours, matching CelesTrak's published update cadence.
- The ISS route starts at the selected launch pad. It searches for the next three
  times the rotating site crosses the SGP4-propagated ISS orbital plane and shows
  the selected and alternative ascent paths.
- The launch leg is a fixed-step RK4, three-degree-of-freedom point-mass simulation.
  It includes inverse-square gravity, Earth rotation, a co-rotating 1976 U.S.
  Standard Atmosphere, drag, altitude-dependent thrust and specific impulse,
  propellant depletion, staging, fairing separation, acceleration/Max-Q throttle
  limits, an upper-stage coast, restart, and circularization.
- A pad-level thrust-to-weight preflight check rejects configurations that cannot
  lift off. Any failed ascent now terminates the route: no ISS transfer or
  alternative orbital paths are generated for an infeasible vehicle.
- Falcon 9 is the editable default. Public SpaceX values are used for dimensions,
  propellant type, and published thrust. Stage masses and unreported performance
  values use explicitly labeled public engineering estimates and are not presented
  as certified SpaceX data.
- The ascent reports propellant use, remaining propellant, burn/staging times,
  insertion altitude and speed, osculating perigee/apogee/inclination, peak proper
  acceleration, peak dynamic pressure, peak Mach within the modeled atmosphere,
  and approximate gravity/drag losses.
- After insertion, an analytical circular parking-orbit coast solves for the
  in-plane phase needed to begin the ideal ISS transfer. Its duration and path
  length are included as a separate mission leg.
- The parking-orbit-to-ISS leg remains an analytical Hohmann-style demonstration.
  Parking-orbit phasing is included, but residual plane correction, operational
  rendezvous targeting, and collision-avoidance constraints are not.
- The displayed segment time is the sum of numerical ascent, parking-orbit
  phasing, and the ideal half-Hohmann transfer. It is not launch-to-docking
  mission elapsed time; proximity operations and docking duration are excluded.
- The Earth-to-Moon route remains a clearly labeled visual mock.
- Automated numerical tests cover standard-atmosphere reference values, ISS plane
  crossings, staged ascent, stable-orbit criteria, numerical state finiteness,
  acceleration limits, inclination targeting, SGP4 state plausibility, transfer
  metrics, and intercept-position matching.
- The production build and automated tests pass as of July 14, 2026.
- Day-specific weather/winds, six-degree-of-freedom attitude, detailed aerodynamics,
  structural loads, engine transients, range safety, operational rendezvous
  targeting, proximity operations, and docking have not been implemented.

The orbital data source is [CelesTrak's GP query service](https://celestrak.org/NORAD/documentation/gp-data-formats.php),
and browser-side propagation uses [satellite.js](https://github.com/shashwatak/satellite-js).
Vehicle data and model boundaries are based on the
[SpaceX Falcon User's Guide](https://www.spacex.com/assets/media/falcon-users-guide-2025-05-09.pdf),
[NASA SMA Falcon 9 public data sheet](https://sma.nasa.gov/LaunchVehicle/assets/spacex-falcon-9-v1.2-data-sheet.pdf),
and [U.S. Standard Atmosphere, 1976](https://ntrs.nasa.gov/citations/19770009539).

## Roadmap to the July MVP

The dates below are target completion dates unless marked complete. The first
new implementation task is the route and trajectory data model; this is the
focused version of the earlier "Days 1-2" work.

| Task | Completion date |
| --- | --- |
| Verify the existing Cesium/Astro foundation and document its limitations | Completed July 13, 2026 |
| Define the July MVP and separate it from the long-term project scope | Completed July 13, 2026 |
| Redesign route data around a departure time, reference frame, position, velocity, mission legs, metrics, and model assumptions | Completed July 13, 2026 |
| Build and test the first physics kernel: vector math, circular-orbit values, vis-viva, Hohmann transfer, plane-change delta-v, and the ideal rocket equation | July 18, 2026 |
| Replace the mock low-Earth-orbit arc with a calculated and sampled Earth-orbit transfer | Completed July 13, 2026 |
| Add current ISS orbital data in OMM form and propagate its displayed position with SGP4 | Completed July 13, 2026 |
| Generate a simplified route from a selected launch site to a parking orbit and then toward the ISS target orbit, including feasibility warnings | Completed July 14, 2026 |
| Display per-leg and total delta-v, travel time, distance, propellant use, and finite-burn maximum G | Completed July 14, 2026 |
| Validate representative results against known analytical values and an independent astrodynamics tool; fix numerical and visualization issues | July 30, 2026 |
| Polish the UI and documentation and tag the educational ISS-route MVP | July 31, 2026 |

## After the July MVP

The following work belongs to later iterations: weather-aware and six-degree-of-
freedom ascent, detailed aerodynamics and structural loads, operational guidance
and range constraints, continuous launch-to-rendezvous optimization, close-proximity
rendezvous and docking, higher-fidelity perturbation propagation, cislunar transfers,
lunar orbit insertion, powered descent, and routing to lunar surface coordinates.

## Run locally

```sh
npm install
npm run dev
```

Optional Cesium ion tokens can be added with `PUBLIC_CESIUM_ION_TOKEN`, but the
current project uses local Cesium Natural Earth imagery for the base globe.
