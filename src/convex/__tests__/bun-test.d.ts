declare module "bun:test" {
  export function describe(name: string, fn: () => void): void;
  export function it(name: string, fn: () => void): void;
  export function expect(value: unknown): {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toContain(expected: unknown): void;
    not: {
      toContain(expected: unknown): void;
      toMatch(expected: string | RegExp): void;
      toThrow(expected?: string | RegExp): void;
      toBe(expected: unknown): void;
    };
    toThrow(expected?: string | RegExp): void;
    toHaveLength(expected: number): void;
    toBeDefined(): void;
    toBeUndefined(): void;
    toBeNull(): void;
    toBeTruthy(): void;
    toBeFalsy(): void;
    toBeGreaterThan(expected: number): void;
    toBeCloseTo(expected: number, digits?: number): void;
    toBeInstanceOf(expected: unknown): void;
    toBeLessThan(expected: number): void;
    toMatch(expected: string | RegExp): void;
    toMatchObject(expected: object): void;
  };
}
