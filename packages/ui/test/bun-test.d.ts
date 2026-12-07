declare module "bun:test" {
  export function describe(name: string, fn: () => void): void
  export function test(name: string, fn: () => void | Promise<void>): void
  export function afterEach(fn: () => void | Promise<void>): void

  export interface Matchers<T> {
    toBe(expected: unknown): void
    toContain(expected: unknown): void
    toBeNull(): void
    toBeGreaterThanOrEqual(expected: number): void
    toBeInstanceOf(expected: unknown): void
    toThrow(): void
    readonly not: Matchers<T>
  }

  export function expect<T>(actual: T): Matchers<T>
}
