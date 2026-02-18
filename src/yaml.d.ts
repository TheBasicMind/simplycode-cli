declare module 'yaml' {
  export function parse(str: string): unknown;
  export function stringify(value: unknown, options?: Record<string, unknown>): string;
}
