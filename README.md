# Orbital Cislunar Route Navigator

An interactive 3D route planner that turns public orbital data and simplified
launch-vehicle physics into calculated Earth-to-ISS trajectory options.

**[Launch the live demo](https://jameszjwchang.github.io/orbital-cislunar-route-navigator/)** ·
**[Read the mission brief](https://jameszjwchang.github.io/orbital-cislunar-route-navigator/about/)**

![Calculated Earth-to-ISS route with ranked launch profiles shown beside the 3D trajectory](docs/readme-hero.png)

**Project status:** The Earth-to-ISS route is a physics-backed educational model.
The Earth-to-Moon route is still a clearly labeled conceptual visualization.
This is not mission-control, launch-guidance, or docking software.

Built by James Chang as a solo project to explore scientific software design,
numerical astrodynamics, typed web applications, and interactive 3D visualization.

## What it does

```text
launch site
  → ranked ISS orbital-plane crossings
  → numerical staged ascent
  → J2 parking-orbit phasing
  → finite-burn Lambert intercept
  → trajectory visualization and mission metrics
```

The planner lets a user choose a launch site, payload mass, parking altitude,
ascent load profile, rendezvous objective, and editable vehicle parameters. For
an ISS mission it then:

1. Propagates a CelesTrak OMM record with SGP4 and searches the next 72 hours for
   launch-site crossings of the ISS orbital plane.
2. Runs a fixed-step, three-degree-of-freedom staged Falcon 9 ascent and keeps the
   achieved Cartesian insertion state rather than substituting an ideal orbit.
3. Searches a shared population of parking-coast and Lambert-transfer candidates,
   screening infeasible periapsis and propulsion requirements.
4. Ranks complete launch profiles for fastest, balanced, and minimum-fuel
   objectives without rerunning the full search for each mode.
5. Refines the winning Lambert seed around finite departure and velocity-matching
   burns, preserving position, velocity, time, and mass across modeled legs.
6. Displays the route in CesiumJS together with launch windows, orbit insertion,
   elapsed time, path length, delta-v, propellant, acceleration, dynamic pressure,
   and model-boundary information.

The long-term idea is a "Google Maps for space," where destinations and route
options can be compared by time, distance, delta-v, propellant, acceleration,
and mission constraints. This milestone deliberately focuses on one defensible,
well-labeled Earth-to-ISS route instead of presenting conceptual paths as solved
missions.

## Skills demonstrated

| Area | Evidence in the project |
| --- | --- |
| Interactive web engineering | TypeScript, Astro, CesiumJS, browser-side route planning, accessible controls, and responsive 3D presentation |
| Numerical simulation | Fixed-step RK4 integration, rotating-Earth initial state, WGS-84 launch geometry, staged mass depletion, atmosphere, drag, thrust variation, throttling, coast, restart, and circularization |
| Astrodynamics | Orbital elements, vis-viva and Hohmann reference calculations, Earth J2 propagation, OMM/SGP4 ephemerides, plane crossings, universal-variable Lambert solving, and finite burns |
| Search and tradeoffs | One shared candidate catalog ranked for fastest, balanced, and minimum-fuel rendezvous objectives with periapsis and propellant-capacity screening |
| Scientific software design | SI-unit typed mission data, explicit reference frames and fidelity metadata, model assumptions, infeasible-route termination, and separate launch/spacecraft propellant accounting |
| Verification and delivery | 87 automated numerical tests, Astro type checking and static builds, GitHub Pages deployment, and scheduled ISS orbital-data refreshes |

## How it works

```text
CelesTrak OMM ──SGP4──► ISS state and orbital plane ─┐
                                                     ├─► launch opportunities
User + vehicle inputs ──RK4 ascent──► achieved state ┘
                                              │
                                              ▼
                              J2 parking-orbit propagation
                                              │
                                              ▼
                              shared Lambert candidate search
                                              │
                                              ▼
                     finite departure burn + Lambert coast
                           + finite ISS velocity match
                                              │
                                              ▼
                            typed route result and Cesium scene
```

The pure physics layer provides vector operations, two-body relationships,
Kepler solving, the ideal rocket equation, and Cartesian-to-classical orbital
elements. Mission solvers compose those primitives into an ascent, a
J2-perturbed parking coast, a Lambert boundary-value solution, and finite
spacecraft burns. The route model carries timestamped state vectors, mission
legs, metrics, reference frames, model fidelity, assumptions, and failure data
to the UI.

The ISS ephemeris remains an external adapter rather than a custom propagator:
the deployment refreshes CelesTrak data on a two-hour schedule, and
`satellite.js` performs SGP4 propagation locally in the browser. The displayed
ISS position is therefore a modeled estimate, not live telemetry.

## Validation

As of August 29, 2026, the test suite contains **87 passing tests across 10 test
files**, and the production build completes with no Astro or TypeScript
diagnostics.

Automated coverage includes:

- analytical circular-orbit, vis-viva, Hohmann, plane-change, rocket-equation,
  and standard-atmosphere reference values;
- WGS-84 geometry, Earth J2 propagation, and universal-variable Lambert cases;
- ISS state plausibility, orbital-plane crossings, and time-aware propagation;
- staged ascent, integration-step convergence, lift-off rejection, staging,
  insertion, acceleration, and Max-Q reporting;
- parking-orbit candidate search, periapsis screening, ranking behavior, and
  propellant feasibility; and
- position/velocity/time/mass continuity, transfer metrics, and final ISS
  intercept-position matching.

These tests check numerical implementation, invariants, and known reference
cases. They do not establish operational trajectory accuracy or certify the
incomplete public vehicle data used by the model.

## Scientific boundaries

The ISS route is intentionally an educational engineering model:

- The ascent is a three-degree-of-freedom point-mass simulation using public or
  explicitly labeled estimated Falcon 9 parameters. It is not SpaceX flight
  software or an operational guidance profile.
- The atmosphere is the 1976 U.S. Standard Atmosphere. Day-specific weather,
  winds, six-degree-of-freedom attitude, detailed aerodynamics, structural
  dynamics, engine transients, and range safety are not modeled.
- Suggested launch times represent orbital-plane geometry, not launch approval,
  infrastructure availability, range corridors, or operational scheduling.
- The post-insertion route models parking-orbit phasing, finite burns, and a
  Lambert coast, but excludes navigation uncertainty, collision avoidance,
  proximity operations, and docking.
- Higher gravity harmonics, long-duration drag, cislunar transfer physics, lunar
  orbit insertion, powered descent, and lunar surface routing remain future work.

## Run locally

### Prerequisites

- Node.js 22.12 or newer
- npm 9.6.5 or newer

```sh
npm ci
npm run dev
```

Open the local URL printed by Astro. The project is configured with the
`/orbital-cislunar-route-navigator` base path for GitHub Pages.

The base globe works with bundled local imagery. For optional Cesium ion world
imagery, copy `.env.example` to `.env` and set:

```text
PUBLIC_CESIUM_ION_TOKEN=your_token
```

Run the verification commands with:

```sh
npm test
npm run build
```

`npm run build` runs `astro check` before producing the static site.

## Project status and next milestones

| Milestone | Status |
| --- | --- |
| Physics-backed educational Earth-to-ISS route | Complete |
| Portfolio README, worked visual example, and current Mission Brief | Current MMP checkpoint |
| Physics-backed Earth-to-Moon and cislunar transfers | Future iteration |
| Higher-fidelity ascent, aerodynamics, perturbations, and operational constraints | Future iteration |
| Close-proximity rendezvous, collision avoidance, and docking phases | Future iteration |

## Sources and assets

- ISS orbital data: [CelesTrak GP data in OMM format](https://celestrak.org/NORAD/documentation/gp-data-formats.php), propagated with [satellite.js](https://github.com/shashwatak/satellite-js).
- Vehicle data and boundaries: [SpaceX Falcon User's Guide](https://www.spacex.com/assets/media/falcon-users-guide-2025-05-09.pdf) and [NASA SMA Falcon 9 public data sheet](https://sma.nasa.gov/LaunchVehicle/assets/spacex-falcon-9-v1.2-data-sheet.pdf).
- Atmosphere model: [U.S. Standard Atmosphere, 1976](https://ntrs.nasa.gov/citations/19770009539).
- ISS visualization asset: [NASA VTAD International Space Station model](public/models/iss/README.md).
- Earth imagery: [NASA Blue Marble attribution and derivative notes](public/textures/README.md).
