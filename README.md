# Orbital Cislunar Route Navigator

Interactive educational route planning and visualization for Earth-orbit and
Earth-Moon concepts.

This is a CesiumJS and Astro educational MVP. It is not mission-control software.
The ISS route now begins at a selected launch site with a numerical staged ascent,
propagates a parking-orbit phasing coast, and continues through a continuous
Lambert intercept. The Moon route remains a conceptual visualization.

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
- The ISS route starts at the selected launch pad. It evaluates plane crossings
  over the next 72 hours and presents the top three complete launch profiles for
  the selected fastest, balanced, or minimum-fuel rendezvous objective. Each
  launch opportunity builds one shared catalog of admissible coast-and-transfer
  samples; all three objectives score that same population, while the UI retains
  one winning trajectory per launch opportunity. Every
  launch site currently listed
  is below the ISS's roughly 51.6° inclination in absolute latitude, so none is
  excluded by direct-injection plane geometry; range corridors and
  launch-site/vehicle infrastructure are not modeled.
- The launch leg is a fixed-step RK4, three-degree-of-freedom point-mass
  simulation with a 0.1-second default step. Launch pads and atmospheric height
  use the WGS-84 ellipsoid; the forces include central gravity with Earth J2,
  Earth rotation, a co-rotating 1976 U.S. Standard Atmosphere, drag,
  altitude-dependent thrust and specific impulse,
  propellant depletion, staging, fairing separation, an acceleration limit, a
  best-effort Max-Q throttle target with explicit exceedance reporting, an
  upper-stage coast, restart, and circularization. The UI offers a 4.0 g
  standard-model preset, a 3.5 g reduced-load preset, and a custom payload-load
  cap. These are idealized throttle commands, not operational Falcon 9 profiles.
- A pad-level thrust-to-weight preflight check rejects configurations that cannot
  lift off. Any failed ascent now terminates the route: no ISS transfer or
  alternative orbital paths are generated for an infeasible vehicle.
- Falcon 9 is the editable default. Public SpaceX values are used for dimensions,
  propellant type, and published thrust. Stage masses and unreported performance
  values use explicitly labeled public engineering estimates and are not presented
  as certified SpaceX data.
- The ascent reports propellant use, remaining propellant, burn/staging times,
  insertion altitude and speed, osculating perigee/apogee/inclination, peak proper
  acceleration with its time and powered-flight phase, time spent commanding the
  acceleration cap, commanded-plane alignment error, peak dynamic pressure, peak
  Mach within the modeled atmosphere, and approximate gravity/drag losses.
- After insertion, the achieved Cartesian state is propagated with central gravity
  and Earth J2. A bounded joint search over parking-coast duration and transfer
  time evaluates candidates whose two-body transfer periapsis stays at least 180
  km above the equatorial reference radius. Fastest minimizes rendezvous time
  within 300 m/s of the sampled fuel minimum; minimum fuel selects the smallest
  two-impulse Lambert-seed delta-v; balanced values elapsed time at 12 m/s per hour and stays
  within 150 m/s of the fuel minimum. These are trajectory-screening constraints,
  not collision or rendezvous safety, and coast duration and distance remain a
  separate mission leg.
- The complete visual coast and transfer trajectories are materialized only for
  the selected winner. Non-selected samples remain compact state-and-metric
  candidates, and mode changes reuse the top-three rankings from the shared
  search instead of rerunning every launch opportunity.
- The parking-orbit-to-ISS leg is a three-dimensional universal-variable Lambert
  solution refined around two finite spacecraft burns. The departure burn is
  integrated forward from the propagated parking state, the velocity-matching
  burn is integrated backward from the exact SGP4 ISS rendezvous state, and a
  shorter Lambert coast is solved between their endpoints. This preserves
  continuous position, velocity, time, and mass across every modeled leg.
- A generic editable orbital-transfer vehicle uses the payload as wet mass and
  models onboard propellant, thrust, specific impulse, an acceleration cap, and
  a finite-burn integration step. Candidate screening rejects Lambert seeds that
  exceed the vehicle's ideal propellant-limited delta-v capacity. The shared
  ranking still uses the inexpensive impulsive Lambert seed delta-v as its proxy;
  only the selected route receives the full finite-burn boundary refinement.
- The displayed segment time is the sum of numerical ascent, parking-orbit
  phasing, and Lambert transfer. It is not launch-to-docking mission elapsed time;
  proximity operations and docking duration are excluded.
- Delta-v is separated into integrated ascent thrust delivery, finite
  post-insertion burn delivery, and any remaining impulsive requirements.
  Launch-vehicle and spacecraft propellant are reported separately and combined
  in the route total.
- The Earth-to-Moon route remains a clearly labeled visual mock.
- Automated numerical tests cover physics-kernel benchmarks, standard-atmosphere
  values, ISS plane crossings, staged ascent, convergence, J2 propagation,
  Lambert reference cases, state continuity, SGP4 state plausibility, transfer
  metrics, periapsis screening, and intercept-position matching.
- The production build and automated tests pass as of July 19, 2026.
- Day-specific weather/winds, six-degree-of-freedom attitude, detailed aerodynamics,
  structural loads, engine transients, range safety, operational rendezvous
  targeting, proximity operations, and docking have not been implemented.

The orbital data source is [CelesTrak's GP query service](https://celestrak.org/NORAD/documentation/gp-data-formats.php),
and browser-side propagation uses [satellite.js](https://github.com/shashwatak/satellite-js).
Vehicle data and model boundaries are based on the
[SpaceX Falcon User's Guide](https://www.spacex.com/assets/media/falcon-users-guide-2025-05-09.pdf),
[NASA SMA Falcon 9 public data sheet](https://sma.nasa.gov/LaunchVehicle/assets/spacex-falcon-9-v1.2-data-sheet.pdf),
and [U.S. Standard Atmosphere, 1976](https://ntrs.nasa.gov/citations/19770009539).

## Physics model architecture

- `physicsKernel.ts` is the pure SI-unit foundation for central bodies, circular
  orbits, vis-viva, Hohmann transfers, plane changes, the ideal rocket equation,
  Kepler solving, and Cartesian-to-classical orbital elements.
- `gravity.ts` and `lambert.ts` provide reusable central/J2 propagation and
  universal-variable boundary-value calculations with reference-case tests.
- Mission solvers compose those primitives: ascent integrates forces and mass,
  rendezvous searches coast and flight time, and the route layer reports model
  boundaries and metrics. SGP4 remains an external ephemeris adapter rather than
  being reimplemented in the kernel.
- Position, velocity, mass, time, force, and propulsion APIs use SI units. Model
  metadata records reference frames and explicitly identifies omitted forces.

## Roadmap to the July MVP

The dates below are target completion dates unless marked complete. The first
new implementation task is the route and trajectory data model; this is the
focused version of the earlier "Days 1-2" work.

| Task | Completion date |
| --- | --- |
| Verify the existing Cesium/Astro foundation and document its limitations | Completed July 13, 2026 |
| Define the July MVP and separate it from the long-term project scope | Completed July 13, 2026 |
| Redesign route data around a departure time, reference frame, position, velocity, mission legs, metrics, and model assumptions | Completed July 13, 2026 |
| Build and test the first physics kernel: vector math, circular-orbit values, vis-viva, Hohmann transfer, plane-change delta-v, and the ideal rocket equation | Completed July 19, 2026 |
| Replace the mock low-Earth-orbit arc with a calculated and sampled Earth-orbit transfer | Completed July 13, 2026 |
| Add current ISS orbital data in OMM form and propagate its displayed position with SGP4 | Completed July 13, 2026 |
| Generate a simplified route from a selected launch site to a parking orbit and then toward the ISS target orbit, including feasibility warnings | Completed July 14, 2026 |
| Display per-leg and total delta-v, travel time, distance, propellant use, and finite-ascent maximum G with acceleration-cap context | Updated July 19, 2026 |
| Validate representative results against known analytical values and independent reference cases; fix numerical and visualization issues | In progress; kernel/Lambert benchmarks completed July 19, 2026 |
| Polish the UI and documentation and tag the educational ISS-route MVP | July 31, 2026 |

## After the July MVP

The following work belongs to later iterations: weather-aware and six-degree-of-
freedom ascent, detailed aerodynamics and structural loads, operational guidance
and range constraints, operational launch-to-rendezvous optimization, close-proximity
rendezvous and docking, higher gravity harmonics and drag propagation, cislunar transfers,
lunar orbit insertion, powered descent, and routing to lunar surface coordinates.

## Run locally

```sh
npm install
npm run dev
```

Optional Cesium ion tokens can be added with `PUBLIC_CESIUM_ION_TOKEN`, but the
current project uses local Cesium Natural Earth imagery for the base globe.
