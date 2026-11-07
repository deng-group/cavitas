import type { Mat3, Vec3 } from "../types";

/** Extrinsic x-y-z Euler rotation, matching `cavitas.rotation_from_angles`. */
export function rotationFromAngles(angles: Vec3): Mat3 {
  const [x, y, z] = angles.map((value) => (value * Math.PI) / 180) as Vec3;
  const cx = Math.cos(x);
  const sx = Math.sin(x);
  const cy = Math.cos(y);
  const sy = Math.sin(y);
  const cz = Math.cos(z);
  const sz = Math.sin(z);
  return [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
}

export function apply(matrix: Mat3, vector: Vec3): Vec3 {
  return matrix.map(
    (row) => row[0] * vector[0] + row[1] * vector[1] + row[2] * vector[2],
  ) as Vec3;
}

export function add(first: Vec3, second: Vec3): Vec3 {
  return [first[0] + second[0], first[1] + second[1], first[2] + second[2]];
}

export function scale(vector: Vec3, factor: number): Vec3 {
  return [vector[0] * factor, vector[1] * factor, vector[2] * factor];
}

/** The cartesian offset of lattice image `cell`. */
export function cellOffset(matrix: Mat3, cell: Vec3): Vec3 {
  return [0, 1, 2].map(
    (axis) =>
      cell[0] * matrix[0][axis] + cell[1] * matrix[1][axis] + cell[2] * matrix[2][axis],
  ) as Vec3;
}

/** Cartesian to fractional, wrapped into the unit cell. */
export function toFractional(inverse: Mat3, cartesian: Vec3): Vec3 {
  return [0, 1, 2].map((column) => {
    const value =
      cartesian[0] * inverse[0][column] +
      cartesian[1] * inverse[1][column] +
      cartesian[2] * inverse[2][column];
    return ((value % 1) + 1) % 1;
  }) as Vec3;
}

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Round to a fixed number of decimals without carrying float noise into the UI. */
export function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function multiplyMatrices(first: Mat3, second: Mat3): Mat3 {
  return first.map((row) =>
    [0, 1, 2].map((column) => row[0] * second[0][column] + row[1] * second[1][column] + row[2] * second[2][column]),
  ) as Mat3;
}

/** A turn of `radians` about a unit axis, right-handed. */
export function rotationAbout(axis: Vec3, radians: number): Mat3 {
  const [x, y, z] = axis;
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  const t = 1 - c;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}

/**
 * The extrinsic x-y-z angles, in degrees, that `rotationFromAngles` turns back
 * into this matrix.
 *
 * At a quarter turn about y the x and z turns act about one axis and only their
 * difference is fixed, so x is taken as zero and z carries all of it.
 */
export function anglesFromRotation(matrix: Mat3): Vec3 {
  const toDegrees = 180 / Math.PI;
  const sine = clamp(-matrix[2][0], -1, 1);
  const y = Math.asin(sine);
  if (Math.abs(sine) >= 1 - 1e-9) {
    const z = Math.atan2(-matrix[0][1], matrix[1][1]);
    return [0, y * toDegrees, z * toDegrees];
  }
  const x = Math.atan2(matrix[2][1], matrix[2][2]);
  const z = Math.atan2(matrix[1][0], matrix[0][0]);
  return [x * toDegrees, y * toDegrees, z * toDegrees];
}
