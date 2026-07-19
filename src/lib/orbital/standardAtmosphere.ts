import {
  STANDARD_GRAVITY_METERS_PER_SECOND_SQUARED as STANDARD_GRAVITY
} from "./physicsKernel";

const SPECIFIC_GAS_CONSTANT_AIR = 287.05287;
const HEAT_CAPACITY_RATIO = 1.4;
const EARTH_GEOPOTENTIAL_RADIUS_METERS = 6_356_766;
const SEA_LEVEL_PRESSURE_PASCALS = 101_325;

const LAYERS = [
  { baseHeight: 0, baseTemperature: 288.15, basePressure: 101_325, lapseRate: -0.0065 },
  { baseHeight: 11_000, baseTemperature: 216.65, basePressure: 22_632.06, lapseRate: 0 },
  { baseHeight: 20_000, baseTemperature: 216.65, basePressure: 5_474.889, lapseRate: 0.001 },
  { baseHeight: 32_000, baseTemperature: 228.65, basePressure: 868.0187, lapseRate: 0.0028 },
  { baseHeight: 47_000, baseTemperature: 270.65, basePressure: 110.9063, lapseRate: 0 },
  { baseHeight: 51_000, baseTemperature: 270.65, basePressure: 66.93887, lapseRate: -0.0028 },
  { baseHeight: 71_000, baseTemperature: 214.65, basePressure: 3.956420, lapseRate: -0.002 }
] as const;

export interface AtmosphereState {
  temperatureKelvin: number;
  pressurePascals: number;
  densityKilogramsPerCubicMeter: number;
  speedOfSoundMetersPerSecond: number;
}

/** 1976 U.S. Standard Atmosphere layer equations through 84.852 km. */
export function getStandardAtmosphere(geometricAltitudeMeters: number): AtmosphereState {
  const altitude = Math.max(0, geometricAltitudeMeters);
  if (altitude >= 84_852) {
    return {
      temperatureKelvin: 186.946,
      pressurePascals: 0,
      densityKilogramsPerCubicMeter: 0,
      // Mach number is not defined once this simplified model has no medium.
      speedOfSoundMetersPerSecond: 0
    };
  }

  const geopotentialHeight =
    (EARTH_GEOPOTENTIAL_RADIUS_METERS * altitude) /
    (EARTH_GEOPOTENTIAL_RADIUS_METERS + altitude);
  const layer = [...LAYERS].reverse().find(({ baseHeight }) => geopotentialHeight >= baseHeight)!;
  const deltaHeight = geopotentialHeight - layer.baseHeight;
  const temperature = layer.baseTemperature + layer.lapseRate * deltaHeight;
  const pressure =
    layer.lapseRate === 0
      ? layer.basePressure *
        Math.exp(
          (-STANDARD_GRAVITY * deltaHeight) /
            (SPECIFIC_GAS_CONSTANT_AIR * layer.baseTemperature)
        )
      : layer.basePressure *
        (temperature / layer.baseTemperature) **
          (-STANDARD_GRAVITY / (layer.lapseRate * SPECIFIC_GAS_CONSTANT_AIR));

  return {
    temperatureKelvin: temperature,
    pressurePascals: pressure,
    densityKilogramsPerCubicMeter: pressure / (SPECIFIC_GAS_CONSTANT_AIR * temperature),
    speedOfSoundMetersPerSecond: Math.sqrt(
      HEAT_CAPACITY_RATIO * SPECIFIC_GAS_CONSTANT_AIR * temperature
    )
  };
}

export function getPressureRatio(pressurePascals: number): number {
  return Math.max(0, Math.min(1, pressurePascals / SEA_LEVEL_PRESSURE_PASCALS));
}
