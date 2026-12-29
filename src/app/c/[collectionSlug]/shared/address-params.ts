/** The path and query of an address with some of its parameters changed. The rest of the query is
 * kept, and one left empty takes its `?` with it. */
export function addressWithParams(
  address: { pathname: string; search: string },
  change: (params: URLSearchParams) => void
): string {
  const params = new URLSearchParams(address.search);
  change(params);
  const query = params.toString();
  return query ? `${address.pathname}?${query}` : address.pathname;
}

/**
 * Change parameters of the address on screen **without asking the server** (#3759), for a parameter
 * that only the browser reads. A navigation of the router renders the whole page on the server again,
 * and an intake document of thousands of copies is seconds of work to render.
 *
 * It starts from the address itself, not from `useSearchParams`, which follows it a render later: two
 * changes from one render would otherwise each start from the same parameters, and the second would
 * put back what the first removed. Next keeps `useSearchParams` in step with it.
 */
export function replaceAddressParams(change: (params: URLSearchParams) => void): void {
  window.history.replaceState(null, "", addressWithParams(window.location, change));
}
