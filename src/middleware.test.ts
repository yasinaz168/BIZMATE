import { describe, expect, it } from "vitest";
import { AUTH_PAGES, PROTECTED_PREFIXES, config } from "./middleware";

describe("middleware matcher", () => {
  it("mencakup tepat semua rute terlindungi dan halaman auth", () => {
    const expected = [...PROTECTED_PREFIXES.map((p) => `${p}/:path*`), ...AUTH_PAGES];
    expect([...config.matcher].sort()).toEqual(expected.sort());
  });
});
