import type { LaunchSimulationParameters } from "./types";

/**
 * Public Falcon 9 data is incomplete. Thrust and geometry come from SpaceX's
 * 2025 Falcon User's Guide. Stage masses and vacuum performance are editable
 * engineering estimates based on NASA SMA's public Falcon 9 v1.2 data sheet.
 */
export const DEFAULT_FALCON_9_PARAMETERS: LaunchSimulationParameters = {
  vehicleId: "falcon-9-block-5",
  payloadMassKilograms: 12_000,
  fairingMassKilograms: 2_000,
  referenceAreaSquareMeters: Math.PI * (3.66 / 2) ** 2,
  dragCoefficient: 0.3,
  targetParkingAltitudeMeters: 200_000,
  maximumProperAccelerationG: 4,
  maximumDynamicPressurePascals: 35_000,
  integrationTimeStepSeconds: 0.1,
  stage1: {
    name: "Falcon 9 first stage (9 x M1D)",
    dryMassKilograms: 27_200,
    propellantMassKilograms: 418_700,
    thrustSeaLevelNewtons: 7_686_000,
    thrustVacuumNewtons: 8_300_000,
    specificImpulseSeaLevelSeconds: 283,
    specificImpulseVacuumSeconds: 312,
    minimumThrottle: 108_300 / 190_000
  },
  stage2: {
    name: "Falcon 9 second stage (MVac)",
    dryMassKilograms: 4_500,
    propellantMassKilograms: 111_500,
    thrustSeaLevelNewtons: 650_000,
    thrustVacuumNewtons: 981_000,
    specificImpulseSeaLevelSeconds: 300,
    specificImpulseVacuumSeconds: 348,
    minimumThrottle: 140_679 / 220_500
  }
};

export function normalizeLaunchParameters(
  input?: Partial<LaunchSimulationParameters>
): LaunchSimulationParameters {
  const defaults = DEFAULT_FALCON_9_PARAMETERS;

  return {
    ...defaults,
    ...input,
    vehicleId: "falcon-9-block-5",
    stage1: { ...defaults.stage1, ...input?.stage1 },
    stage2: { ...defaults.stage2, ...input?.stage2 }
  };
}

export function validateLaunchParameters(parameters: LaunchSimulationParameters): void {
  const positiveValues: Array<[string, number]> = [
    ["payload mass", parameters.payloadMassKilograms],
    ["fairing mass", parameters.fairingMassKilograms],
    ["reference area", parameters.referenceAreaSquareMeters],
    ["drag coefficient", parameters.dragCoefficient],
    ["parking altitude", parameters.targetParkingAltitudeMeters],
    ["maximum acceleration", parameters.maximumProperAccelerationG],
    ["maximum dynamic pressure", parameters.maximumDynamicPressurePascals],
    ["integration time step", parameters.integrationTimeStepSeconds]
  ];

  for (const stage of [parameters.stage1, parameters.stage2]) {
    positiveValues.push(
      [`${stage.name} dry mass`, stage.dryMassKilograms],
      [`${stage.name} propellant mass`, stage.propellantMassKilograms],
      [`${stage.name} sea-level thrust`, stage.thrustSeaLevelNewtons],
      [`${stage.name} vacuum thrust`, stage.thrustVacuumNewtons],
      [`${stage.name} sea-level Isp`, stage.specificImpulseSeaLevelSeconds],
      [`${stage.name} vacuum Isp`, stage.specificImpulseVacuumSeconds]
    );
  }

  for (const [label, value] of positiveValues) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${label} must be greater than zero.`);
    }
  }

  if (
    parameters.integrationTimeStepSeconds < 0.025 ||
    parameters.integrationTimeStepSeconds > 0.1
  ) {
    throw new Error("Integration time step must be between 0.025 and 0.1 seconds.");
  }

  if (
    parameters.targetParkingAltitudeMeters < 185_000 ||
    parameters.targetParkingAltitudeMeters > 1_000_000
  ) {
    throw new Error("Parking altitude must be between 185 km and 1,000 km.");
  }

  for (const stage of [parameters.stage1, parameters.stage2]) {
    if (
      !Number.isFinite(stage.minimumThrottle) ||
      stage.minimumThrottle <= 0 ||
      stage.minimumThrottle > 1
    ) {
      throw new Error(`${stage.name} minimum throttle must be between 0 and 1.`);
    }
  }
}
