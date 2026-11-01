import { describe, expect, it } from "vitest";
import { completedCode } from "../src/ui/code.ts";

describe("the digit row", () => {
  it("reports nothing until every box has a digit", () => {
    expect(completedCode(["1", "", "", "", "", ""])).toBeNull();
    expect(completedCode(["1", "2", "3", "4", "5", ""])).toBeNull();
    expect(completedCode([])).toBeNull();
  });

  it("reports the code once the row is full", () => {
    expect(completedCode(["1", "2", "3", "4", "5", "6"])).toBe("123456");
  });

  it("does not treat a joined string as proof that nothing is empty", () => {
    // The defect this module exists for: `"123456".includes("")` is true, so a
    // guard written against the joined string is always false and the row never
    // completes. A full row must still report a code.
    expect("123456".includes("")).toBe(true);
    expect(completedCode(["1", "2", "3", "4", "5", "6"])).toBe("123456");
  });

  it("keeps leading zeros, because a code is text and not a number", () => {
    expect(completedCode(["0", "0", "4", "2", "0", "7"])).toBe("004207");
  });
});
