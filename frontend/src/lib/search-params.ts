/** A page's `searchParams`, as Next passes them to server components. */
export type SearchParams = Record<string, string | string[] | undefined>;

/** Reads one parameter as `URLSearchParams.get` does in the browser: the first value, or null. */
export function searchParamReader(params: SearchParams) {
  return (key: string): string | null => {
    const value = params[key];
    return (Array.isArray(value) ? value[0] : value) ?? null;
  };
}
