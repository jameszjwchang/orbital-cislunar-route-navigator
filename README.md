# Orbital Cislunar Route Navigator

Interactive educational route planning and visualization for Earth-orbit and
Earth-Moon concepts.

This is a CesiumJS and Astro educational MVP. It is not mission-control software.
The ISS route now includes a physics-backed preliminary orbit-to-orbit transfer;
the Moon route remains a conceptual visualization.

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
- The Earth-orbit route is a calculated coplanar Hohmann-style transfer from an
  idealized 200 km parking orbit to a future SGP4-propagated ISS intercept.
- The transfer reports calculated time, path length, and impulsive delta-v. It
  deliberately leaves propellant and maximum G unavailable until vehicle and
  finite-burn models exist.
- The Earth-to-Moon route remains a clearly labeled visual mock.
- Automated numerical tests cover plausible ISS state values, the redesigned
  schema, transfer metrics, finite state vectors, and intercept-position matching.
- The production build and automated tests pass as of July 13, 2026.
- Atmospheric ascent, launch-window search, vehicle modeling, propellant use,
  maximum-G calculation, rendezvous proximity operations, and docking have not
  been implemented yet.

The orbital data source is [CelesTrak's GP query service](https://celestrak.org/NORAD/documentation/gp-data-formats.php),
and browser-side propagation uses [satellite.js](https://github.com/shashwatak/satellite-js).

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
| Generate a simplified route from a selected launch site to a parking orbit and then toward the ISS target orbit, including feasibility warnings | July 26, 2026 |
| Display per-leg and total delta-v, travel time, distance, and assumption-based propellant estimates; leave maximum G unavailable unless a finite-burn model supports it | July 28, 2026 |
| Validate representative results against known analytical values and an independent astrodynamics tool; fix numerical and visualization issues | July 30, 2026 |
| Polish the UI and documentation and tag the educational ISS-route MVP | July 31, 2026 |

## After the July MVP

The following work belongs to later iterations: detailed atmospheric ascent,
finite-thrust and staged vehicle simulation, meaningful maximum-G and comfort
estimation, close-proximity rendezvous and docking, high-fidelity numerical
propagation, optimized route alternatives, cislunar transfers, lunar orbit
insertion, powered descent, and routing to lunar surface coordinates.

## Run locally

```sh
npm install
npm run dev
```

Optional Cesium ion tokens can be added with `PUBLIC_CESIUM_ION_TOKEN`, but the
current project uses local Cesium Natural Earth imagery for the base globe.
