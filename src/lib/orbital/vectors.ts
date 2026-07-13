import type { Vector3Meters } from "./types";

export function add(a: Vector3Meters, b: Vector3Meters): Vector3Meters {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subtract(a: Vector3Meters, b: Vector3Meters): Vector3Meters {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(vector: Vector3Meters, factor: number): Vector3Meters {
  return { x: vector.x * factor, y: vector.y * factor, z: vector.z * factor };
}

export function magnitude(vector: Vector3Meters): number {
  return Math.hypot(vector.x, vector.y, vector.z);
}

export function normalize(vector: Vector3Meters): Vector3Meters {
  const length = magnitude(vector);

  if (!Number.isFinite(length) || length === 0) {
    throw new Error("Cannot normalize a zero-length or non-finite vector.");
  }

  return scale(vector, 1 / length);
}

export function cross(a: Vector3Meters, b: Vector3Meters): Vector3Meters {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x
  };
}

export function dot(a: Vector3Meters, b: Vector3Meters): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function distance(a: Vector3Meters, b: Vector3Meters): number {
  return magnitude(subtract(a, b));
}

export function sumPathLength(points: Vector3Meters[]): number {
  let total = 0;

  for (let index = 1; index < points.length; index += 1) {
    total += distance(points[index - 1], points[index]);
  }

  return total;
}
