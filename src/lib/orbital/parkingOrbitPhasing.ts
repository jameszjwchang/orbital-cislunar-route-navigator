import type { IssOmmRecord } from "./issEphemeris";
import {
  propagateParkingState,
  solveParkingOrbitRendezvous,
  type ParkingRendezvousSolution
} from "./rendezvous";
import {
  EARTH_CENTRAL_BODY,
  circularOrbitPeriod
} from "./physicsKernel";
import type {
  MissionLeg,
  RendezvousProfileMode,
  StateVector,
  TrajectoryPoint
} from "./types";
import { magnitude } from "./vectors";

const MAXIMUM_TRAJECTORY_SAMPLES = 1_500;
// Six exact 30-second propagation steps. Keeping output samples on the same
// global grid prevents RK4 remainder resets from introducing coast-state drift.
const TRAJECTORY_SAMPLE_INTERVAL_SECONDS = 180;

export interface ParkingOrbitPhasingResult {
  leg: MissionLeg;
  transferDeparture: Date;
  parkingRadiusMeters: number;
  departureState: StateVector;
  rendezvous: ParkingRendezvousSolution;
}

export function buildParkingOrbitPhasingLeg(
  omm: IssOmmRecord,
  insertionState: StateVector,
  mode: RendezvousProfileMode = "minimum-fuel",
  rendezvousOverride?: ParkingRendezvousSolution,
  maximumTotalDeltaVMetersPerSecond?: number
): ParkingOrbitPhasingResult {
  const rendezvous = rendezvousOverride ??
    solveParkingOrbitRendezvous(omm, insertionState, mode, {
      maximumTotalDeltaVMetersPerSecond
    });
  const sampled = sampleParkingOrbit(
    insertionState,
    rendezvous.departureState,
    rendezvous.waitSeconds
  );
  const parkingOrbitRevolutions = rendezvous.waitSeconds / circularOrbitPeriod(
    EARTH_CENTRAL_BODY,
    rendezvous.parkingSemiMajorAxisMeters
  );

  return {
    transferDeparture: rendezvous.transferDeparture,
    parkingRadiusMeters: rendezvous.parkingSemiMajorAxisMeters,
    departureState: rendezvous.departureState,
    rendezvous,
    leg: {
      id: "parking-orbit-phasing-coast",
      name: "Parking-orbit phasing coast",
      type: "parking-orbit-coast",
      model: {
        name: "J2-perturbed parking-orbit rendezvous search",
        fidelity: "numerical",
        referenceFrame: insertionState.referenceFrame,
        propagator: "Fixed-step RK4 coast with joint Lambert opportunity search",
        forces: ["Central Earth gravity", "Earth J2 oblateness"],
        dataSource: "CelesTrak GP OMM and satellite.js SGP4 target state",
        dataEpochIso: normalizeOmmEpoch(omm.EPOCH)
      },
      trajectory: sampled.trajectory,
      metrics: {
        durationSeconds: rendezvous.waitSeconds,
        distanceMeters: sampled.distanceMeters,
        ascentDeliveredMetersPerSecond: 0,
        impulsiveManeuversMetersPerSecond: 0,
        finiteBurnDeliveredMetersPerSecond: 0,
        totalModeledMetersPerSecond: 0,
        deltaVMetersPerSecond: 0,
        ascentPropellantKilograms: 0,
        spacecraftPropellantKilograms: 0,
        propellantKilograms: 0,
        peakProperAccelerationG: null
      },
      assumptions: [
        {
          id: "numerical-parking-phasing",
          title: "Parking-orbit phasing time is included",
          detail:
            `The achieved insertion state is propagated while a bounded 0–72 hour coast and 30–90 minute Lambert time-of-flight search applies the ${formatProfileMode(mode)} objective to candidates whose two-body periapsis is at least 180 km above Earth's equatorial reference radius. This route coasts for about ${parkingOrbitRevolutions.toFixed(1)} parking-orbit revolutions before its transfer burn.`,
          consequence:
            `${describeProfileTradeoff(mode)} The result is local to this sampled search and is neither a collision-safe rendezvous nor a docking timeline.`
        },
        {
          id: "j2-parking-orbit",
          title: "Earth oblateness is included during phasing",
          detail:
            "The parking orbit is propagated from the actual insertion position and velocity with central gravity and the Earth J2 harmonic.",
          consequence:
            "Differential nodal precession is represented, while thermospheric drag, higher gravity harmonics, navigation errors, and correction burns remain omitted."
        },
        {
          id: "lambert-opportunity-search",
          title: "Continuous three-dimensional transfer handoff",
          detail:
            `The selected opportunity coasts for ${(rendezvous.waitSeconds / 3_600).toFixed(2)} hours, then uses a ${(rendezvous.transferDurationSeconds / 60).toFixed(1)} minute Lambert seed with a ${rendezvous.totalDeltaVMetersPerSecond.toFixed(1)} m/s two-impulse proxy and ${(rendezvous.transferPeriapsisAltitudeMeters / 1_000).toFixed(1)} km two-body periapsis altitude.`,
          consequence:
            "The coast ends at the finite departure-burn start state; collision avoidance, proximity operations, and docking remain outside the model."
        }
      ]
    }
  };
}

function formatProfileMode(mode: RendezvousProfileMode): string {
  if (mode === "fastest") return "fastest-rendezvous";
  if (mode === "balanced") return "balanced operational";
  return "minimum-fuel";
}

function describeProfileTradeoff(mode: RendezvousProfileMode): string {
  if (mode === "fastest") {
    return "Elapsed rendezvous time is minimized while limiting the result to 300 m/s above the sampled minimum-fuel requirement.";
  }
  if (mode === "balanced") {
    return "Delta-v and elapsed time share the score, with time valued at 12 m/s per hour and candidates limited to 150 m/s above the sampled minimum-fuel requirement.";
  }
  return "Elapsed crew time has no cost in this fuel-only objective, so it can deliberately prefer many phasing orbits.";
}

function sampleParkingOrbit(
  insertionState: StateVector,
  departureState: StateVector,
  durationSeconds: number
): { trajectory: TrajectoryPoint[]; distanceMeters: number } {
  const insertionTime = new Date(insertionState.timestampIso);
  const wholeIntervals = Math.floor(
    durationSeconds / TRAJECTORY_SAMPLE_INTERVAL_SECONDS
  );
  const elapsedSamples = Array.from(
    { length: wholeIntervals + 1 },
    (_, index) => index * TRAJECTORY_SAMPLE_INTERVAL_SECONDS
  );
  if (durationSeconds - elapsedSamples[elapsedSamples.length - 1] > 1e-9) {
    elapsedSamples.push(durationSeconds);
  }
  if (elapsedSamples.length === 1) {
    elapsedSamples.push(durationSeconds);
  }
  if (elapsedSamples.length > MAXIMUM_TRAJECTORY_SAMPLES) {
    throw new Error("Parking-orbit trajectory exceeded its sample budget.");
  }
  const trajectory: TrajectoryPoint[] = [];
  let previousState = insertionState;
  let previousElapsedSeconds = 0;
  let distanceMeters = 0;

  for (let index = 0; index < elapsedSamples.length; index += 1) {
    const elapsedSeconds = elapsedSamples[index];
    let state: StateVector;

    if (index === 0) {
      state = insertionState;
    } else if (index === elapsedSamples.length - 1) {
      state = departureState;
    } else {
      state = propagateParkingState(
        previousState,
        new Date(previousState.timestampIso),
        elapsedSeconds - previousElapsedSeconds
      );
    }

    if (index > 0) {
      const intervalSeconds = elapsedSeconds - previousElapsedSeconds;
      distanceMeters +=
        0.5 *
        (magnitude(previousState.velocityMetersPerSecond) +
          magnitude(state.velocityMetersPerSecond)) *
        intervalSeconds;
    }

    trajectory.push({
      ...state,
      timestampIso: new Date(
        insertionTime.getTime() + elapsedSeconds * 1_000
      ).toISOString(),
      label:
        index === 0
          ? "Parking-orbit insertion"
          : index === elapsedSamples.length - 1
            ? "Lambert transfer departure opportunity"
            : "J2-perturbed parking-orbit coast",
      elapsedSeconds
    });
    previousState = state;
    previousElapsedSeconds = elapsedSeconds;
  }

  return { trajectory, distanceMeters };
}

function normalizeOmmEpoch(value: string): string {
  return new Date(value.endsWith("Z") ? value : `${value}Z`).toISOString();
}
