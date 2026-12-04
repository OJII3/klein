import type { CheckInClock } from "../ports/check-in-clock";

export class SystemCheckInClock implements CheckInClock {
  now(): number {
    return Date.now();
  }
}
