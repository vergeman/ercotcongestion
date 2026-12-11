export const TIME_PARAMS = ["t", "ws", "we", "run", "span"] as const;
export const MAP_VIEW_PARAMS = ["view", "data"] as const;

const NAVIGATION_PARAMS = [
  ...TIME_PARAMS,
  "constraint", "sp",
  ...MAP_VIEW_PARAMS,
  "tab", "lens", "val", "basis_mu", "q", "constraint_search", "type", "zone", "sp_a", "sp_b",
] as const;

export type NavigationPath = "/" | "/map" | "/matrix" | "/scoreboard" | "/about";

export function navigationParams(search: string): URLSearchParams {
  const source = new URLSearchParams(search);
  const params = new URLSearchParams();
  for (const key of NAVIGATION_PARAMS) {
    const value = source.get(key);
    if (value !== null) params.set(key, value);
  }
  for (const key of ["pinned_constraint", "pinned_sp"]) {
    for (const value of source.getAll(key)) params.append(key, value);
  }
  return params;
}

export function navigationHref(path: NavigationPath, search: string): string {
  const query = navigationParams(search).toString();
  return query ? path + "?" + query : path;
}
