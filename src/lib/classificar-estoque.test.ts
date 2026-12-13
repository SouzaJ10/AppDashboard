import { describe, expect, it } from "vitest";

import { classificarEstoque } from "@/lib/classificar-estoque";

describe("classificarEstoque", () => {
  it.each([
    [-2, "Zerado", "destructive"],
    [0, "Zerado", "destructive"],
    [2, "Crítico", "warning"],
    [3, "Crítico", "warning"],
    [4, "OK", "success"],
  ] as const)("classifica estoque %s", (estoque, label, tone) => {
    expect(classificarEstoque(estoque, 3)).toEqual({ label, tone });
  });
});
