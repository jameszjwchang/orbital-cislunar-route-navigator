import type { TransferVehicleParameters } from "./types";
import { STANDARD_GRAVITY_METERS_PER_SECOND_SQUARED as STANDARD_GRAVITY } from "./physicsKernel";

/**
 * Generic educational orbital-transfer stage sized for the default 12 t
 * payload/spacecraft wet mass. It does not represent a named flight vehicle.
 */
export const DEFAULT_TRANSFER_VEHICLE_PARAMETERS: TransferVehicleParameters = {
  propellantMassKilograms: 2_000,
  thrustNewtons: 24_000,
  specificImpulseSeconds: 320,
  maximumProperAccelerationG: 0.25,
  integrationTimeStepSeconds: 0.25
};

export function normalizeTransferVehicleParameters(
  input?: Partial<TransferVehicleParameters>
): TransferVehicleParameters {
  return {
    ...DEFAULT_TRANSFER_VEHICLE_PARAMETERS,
    ...input
  };
}

export function validateTransferVehicleParameters(
  parameters: TransferVehicleParameters,
  wetMassKilograms: number
): void {
  const positiveValues: Array<[string, number]> = [
    ["transfer propellant mass", parameters.propellantMassKilograms],
    ["transfer thrust", parameters.thrustNewtons],
    ["transfer specific impulse", parameters.specificImpulseSeconds],
    ["transfer maximum acceleration", parameters.maximumProperAccelerationG],
    ["transfer integration time step", parameters.integrationTimeStepSeconds],
    ["payload/spacecraft wet mass", wetMassKilograms]
  ];

  for (const [label, value] of positiveValues) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${label} must be greater than zero.`);
    }
  }

  if (parameters.propellantMassKilograms >= wetMassKilograms) {
    throw new Error(
      "Transfer propellant mass must be less than the payload/spacecraft wet mass."
    );
  }

  if (
    parameters.integrationTimeStepSeconds < 0.05 ||
    parameters.integrationTimeStepSeconds > 1
  ) {
    throw new Error(
      "Transfer integration time step must be between 0.05 and 1 second."
    );
  }
}

export function getTransferVehicleDeltaVCapacity(
  parameters: TransferVehicleParameters,
  wetMassKilograms: number
): number {
  const dryMassKilograms =
    wetMassKilograms - parameters.propellantMassKilograms;
  if (dryMassKilograms <= 0) return 0;
  return parameters.specificImpulseSeconds * STANDARD_GRAVITY *
    Math.log(wetMassKilograms / dryMassKilograms);
}
