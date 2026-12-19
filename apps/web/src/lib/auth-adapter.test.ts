import { describe, expect, test } from "bun:test";

import { PREVIEW_MESSAGE, previewAuthAdapter } from "./auth-adapter";
import { AUTH_ENABLED, authAdapter } from "./auth-mode";

describe("auth adapter", () => {
  test("sign-in is off and the screens get the preview adapter", () => {
    expect(AUTH_ENABLED).toBe(false);
    expect(authAdapter()).toBe(previewAuthAdapter);
    expect(authAdapter().mode).toBe("preview");
  });

  test("the preview adapter never sends anything", async () => {
    const calls: unknown[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (...args: unknown[]) => {
      calls.push(args);
      throw new Error("no network in preview");
    }) as unknown as typeof fetch;
    try {
      const a = previewAuthAdapter;
      for (const r of [
        await a.signIn("a@b.co", "winter2026"),
        await a.requestPasswordReset("a@b.co"),
        await a.confirmPasswordReset("a@b.co", "123456", "winter2026"),
        await a.requestAccess({ name: "Asha Rao", email: "a@b.co", note: "Weekend driving" }),
        await a.respondToChallenge({ session: "s", challenge: "SOFTWARE_TOKEN_MFA", email: "a@b.co", code: "123456" }),
      ])
        expect(r).toEqual({ kind: "preview", message: PREVIEW_MESSAGE });
      await a.signOut();
      expect(calls).toHaveLength(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
