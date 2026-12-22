# Orbital Cislunar Route Navigator

**Browser-based numerical simulation of Earth-to-ISS ascent and orbital transfer**

An interactive scientific computing project that connects staged launch simulation, orbital-plane launch opportunities, parking-orbit phasing, and finite-burn intercept targeting in a continuous trajectory model.

The implemented Earth-to-ISS workflow combines an educational Falcon 9 ascent model, SGP4-propagated ISS orbital data, and a generic transfer spacecraft. Users can compare sampled mission profiles by elapsed time and rendezvous Δv, inspect propulsion and flight-load estimates, and explore the resulting trajectory in CesiumJS.

Cislunar routing is a development objective; the current Moon visualization is conceptual.

[Open the interactive demo](https://jameszjwchang.github.io/orbital-cislunar-route-navigator/)

![Calculated Earth-to-ISS route with ranked launch profiles shown beside the 3D trajectory](docs/readme-hero.png)

*Illustrative Earth-to-ISS simulation showing candidate profiles and a modeled trajectory. The screenshot is not a reproducible numerical benchmark.*

## Capabilities and status

| Capability | Status |
| --- | --- |
| Earth-to-ISS ascent, parking coast, and finite-burn intercept | Implemented educational model |
| Fastest, balanced, and minimum-fuel profile comparison | Implemented over a shared candidate population |
| Moon overview | Conceptual visualization; no calculated lunar transfer |
| Tiangong, lunar orbit insertion, and lunar surface routes | Not implemented |
| Close-proximity operations, collision avoidance, and docking | Not implemented |

Inputs include launch site, departure/search time, payload mass, parking altitude, ascent load profile, rendezvous objective, and editable vehicle parameters. Results include launch opportunities, achieved insertion state, elapsed time, path length, Δv, propellant use, acceleration, dynamic pressure, and model assumptions.

## Computational methodology

```text
CelesTrak OMM → SGP4 ISS ephemeris
                        ↓
Launch site + search time → orbital-plane launch opportunities
                                      ↓
Vehicle + mission inputs → staged RK4 ascent → achieved insertion state
                                                        ↓
                                             J2 parking-orbit phasing
                                                        ↓
                                         shared Lambert candidate search
                                                        ↓
                                         finite-burn intercept refinement
                                                        ↓
                                          mission metrics + Cesium scene
```

| Stage | Method | Principal approximation or boundary |
| --- | --- | --- |
| ISS target | CelesTrak OMM propagated with SGP4 through `satellite.js` | Modeled ephemeris, not live telemetry; results depend on the source epoch |
| Launch opportunities | Launch-site crossings of the ISS orbital plane within a 72-hour search | Geometric opportunities; operational availability and range constraints are excluded |
| Ascent | Fixed-step RK4, three-degree-of-freedom point mass, staged mass depletion, pressure-dependent thrust, drag, and throttling | Standard atmosphere, simplified pitch guidance, and estimated vehicle parameters |
| Parking coast | Numerical propagation with Earth J2 from the achieved ascent state | Higher gravity harmonics and atmospheric drag are omitted |
| Intercept | Universal-variable Lambert search followed by finite departure and velocity-matching burn refinement | Central gravity during transfer and simplified constant-inertial-direction burn steering |

The solver retains the achieved ascent position and velocity as the orbital handoff. Transfer candidates are screened for periapsis and propulsion capacity; finite-burn refinement accounts for burn duration and mass depletion.

Mission states carry explicit units and reference-frame labels. Numerical quantities use SI units, times use UTC ISO timestamps, and Earth-centered mission state vectors are labeled TEME, matching the SGP4 target output. Launch geometry uses the WGS-84 ellipsoid and includes Earth's rotation. These conventions are model interfaces, not a claim of precision Earth-orientation modeling.

The three rendezvous objectives rank a shared sampled candidate population: **fastest** prioritizes elapsed time subject to a Δv allowance, **balanced** combines time and Δv, and **minimum fuel** uses rendezvous Δv as its ranking quantity. These are search-based tradeoffs, not guarantees of global optimality. Launch and transfer-spacecraft propellant are accounted for separately.

## Verification and limitations

The automated suite covers numerical primitives, mission composition, and UI state utilities. Verification includes:

- Analytical and reference benchmarks for circular orbits, Hohmann transfers, the rocket equation, Kepler solving, orbital elements, and Lambert solutions.
- Atmosphere reference values and bounded orbital propagation.
- Ascent integration step-size sensitivity and transfer endpoint consistency.
- Position, velocity, time, and mass continuity across modeled mission legs.
- Rejection of invalid inputs, mismatched frames or epochs, and infeasible periapsis or propulsion requirements.

Two concrete acceptance criteria illustrate the numerical checks:

| Test case | Acceptance criterion |
| --- | --- |
| Propagate a Lambert departure state to its requested endpoint | Position discrepancy below 0.1 m for the tested case |
| Reduce the ascent RK4 step from 0.1 s to 0.05 s | Perigee changes by less than 10 m and apogee by less than 5 m for the tested case |

These thresholds are **test tolerances, not real-world prediction accuracy**. The tests provide numerical and software verification; they do not establish agreement with actual Falcon 9 flight data or operational ISS rendezvous plans. See the [Lambert tests](src/lib/orbital/lambert.test.ts) and [ascent tests](src/lib/orbital/launchPhysics.test.ts) for their inputs and assertions.

The model has explicit scientific boundaries:

- Falcon 9 defaults combine public parameters with editable engineering estimates, including stage masses. Guidance is educational and does not represent SpaceX flight software. The transfer spacecraft is a generic model, not a named flight vehicle.
- The 1976 U.S. Standard Atmosphere replaces day-specific weather and winds. Attitude dynamics, detailed aerodynamics, structural dynamics, engine transients, and range safety are excluded.
- Suggested launch times describe orbital-plane geometry. They do not establish launch approval, pad/vehicle compatibility, or infrastructure availability.
- The transfer ends at a modeled ISS intercept with velocity matching. Navigation uncertainty, collision avoidance, proximity operations, and docking are excluded.
- J2 is included during parking-orbit phasing, but omitted during transfer. Higher gravity harmonics, long-duration orbital drag, and calculated cislunar trajectories remain outside the implemented route model.

## Running and reproducing calculations

Use **Node.js 22.12.0 or newer** and npm. From the repository root:

```sh
npm ci
npm run dev
```

Open [the local application](http://localhost:4321/orbital-cislunar-route-navigator/). If Astro selects a different port, use the printed port with the same base path.

Run verification and produce the static site with:

```sh
npm test
npm run build
```

`npm test` runs the Vitest suite. `npm run build` runs Astro checking and the production build; `npm run check` runs checking alone. The deployment workflow builds and publishes the site but does not currently run the test suite.

### Orbital data and reproducibility

During `npm run dev`, the server fetches ISS elements from CelesTrak on demand and caches them for two hours. The tracker checks the local endpoint every five minutes. Failed refreshes retain the latest valid elements and retry after five minutes. The committed [ISS OMM snapshot](public/data/iss-omm.json) serves as an offline fallback and a fixed input for numerical tests and local static builds. The deployment workflow fetches a replacement from CelesTrak at build time and is scheduled every two hours; scheduled execution can be delayed. This refresh updates the deployed artifact, not the committed snapshot. The browser propagates the deployed record locally.

To reproduce a calculation, retain:

- The repository commit and lockfile, plus the Node.js version.
- The exact OMM record used, including its epoch; preserve the record itself because deployment data can change.
- The launch site, UTC departure/search time, automatic launch-window selection setting, and selected opportunity.
- All launch and transfer-vehicle parameters, integration steps, ascent profile, and rendezvous ranking mode.

For historical examples, choose a calculation time near the retained OMM epoch and report that epoch alongside the result. The default current-time input and the changing online demo do not define a fixed benchmark. Reproducing the existing tests requires keeping their committed OMM input unchanged.

## Software architecture

| Engineering contribution | Implementation |
| --- | --- |
| Typed scientific data | TypeScript mission states, legs, units, reference frames, fidelity metadata, assumptions, and failure information |
| Composable numerical modules | Physics primitives, ephemeris adapter, ascent integration, parking propagation, and transfer targeting in `src/lib/orbital/` |
| Browser-side computation | Route planning in a Web Worker, keeping the interface responsive during the search |
| Interactive visualization | Astro and CesiumJS present trajectories, profile comparisons, and mission diagnostics |

## Future work

- Independent comparisons against reference solvers and suitable flight data.
- Broader convergence and sensitivity studies across vehicle parameters, integration steps, and mission conditions.
- Calculated Earth-to-Moon transfers and lunar orbit insertion, with explicit model boundaries and verification cases.
- Higher-fidelity perturbations, ascent models, and operational constraints.

## References and assets

### Orbital data and propagation

- [CelesTrak GP data in OMM format](https://celestrak.org/NORAD/documentation/gp-data-formats.php).
- [satellite.js SGP4 implementation](https://github.com/shashwatak/satellite-js).

### Physical models

- [U.S. Standard Atmosphere, 1976](https://ntrs.nasa.gov/citations/19770009539).
- Implemented numerical benchmarks and their tolerances are documented in the [orbital test suite](src/lib/orbital/).

### Vehicle parameter sources

- [SpaceX Falcon User's Guide](https://www.spacex.com/assets/media/falcon-users-guide-2025-05-09.pdf).
- [NASA SMA Falcon 9 public data sheet](https://sma.nasa.gov/LaunchVehicle/assets/spacex-falcon-9-v1.2-data-sheet.pdf).
- [Launch defaults and estimate notes](src/lib/orbital/launchVehicles.ts) and [generic transfer-spacecraft defaults](src/lib/orbital/transferVehicles.ts).

### Visual assets

- [NASA VTAD International Space Station model and attribution](public/models/iss/README.md).
- [NASA Blue Marble attribution and derivative notes](public/textures/README.md).
