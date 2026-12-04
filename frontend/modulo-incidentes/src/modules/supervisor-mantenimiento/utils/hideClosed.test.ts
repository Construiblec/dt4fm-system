import { describe, expect, it } from "vitest";
import { shouldHideClosed } from "@/modules/supervisor-mantenimiento/utils/hideClosed";

describe("shouldHideClosed", () => {
  it("oculta cerrados solo con estado ALL y toggle apagado", () => {
    expect(shouldHideClosed("ALL", false)).toBe(true);
  });

  it("no oculta si el toggle está encendido", () => {
    expect(shouldHideClosed("ALL", true)).toBe(false);
  });

  it("respeta un estado explícito, incluso uno cerrado", () => {
    expect(shouldHideClosed("Completed", false)).toBe(false);
  });
});
