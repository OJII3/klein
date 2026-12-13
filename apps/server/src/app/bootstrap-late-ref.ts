/**
 * Why: mutually dependent services are constructed in sequence, so the later
 * service is handed to the earlier one through a provider callback. The ref
 * fails loudly when read before it is set instead of leaking an undefined
 * service into a callback.
 */
export class LateRef<T> {
  private value: T | undefined;

  constructor(private readonly name: string) {}

  set(value: T): void {
    if (this.value !== undefined) {
      throw new Error(`LateRef "${this.name}" was assigned twice`);
    }
    this.value = value;
  }

  get(): T {
    if (this.value === undefined) {
      throw new Error(`LateRef "${this.name}" was read before it was assigned`);
    }
    return this.value;
  }

  peek(): T | undefined {
    return this.value;
  }
}

export function createLateRef<T>(name: string): LateRef<T> {
  return new LateRef<T>(name);
}
