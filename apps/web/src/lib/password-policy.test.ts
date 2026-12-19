import { expect, test } from "bun:test";

import { passwordProblems } from "./password-policy";

test("matches the Cognito pool policy", () => {
  expect(passwordProblems("winter2026")).toEqual([]);
  expect(passwordProblems("short1")).toEqual(["at least 8 characters"]);
  expect(passwordProblems("ALLCAPS123")).toEqual(["a lowercase letter"]);
  expect(passwordProblems("nonumbers")).toEqual(["a number"]);
  expect(passwordProblems("")).toHaveLength(3);
});
