export interface LocationFixInput {
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracyMeters?: number;
  readonly headingDegrees?: number;
  readonly speedMetersPerSecond?: number;
}

export interface LocationFix extends LocationFixInput {
  readonly receivedAt: string;
}
