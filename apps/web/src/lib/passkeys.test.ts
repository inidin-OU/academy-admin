// Covers “passkeys in the console's pages”, including the case “say what went wrong: the API's code, a closed prompt, an authenticator added already”.
import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { errorText, t } from "./i18n";
import { deviceName, passkeyErrorCode } from "./passkeys";

describe("passkeys in the console's pages", () => {
  it("say what went wrong: the API's code, a closed prompt, an authenticator added already", () => {
    expect(passkeyErrorCode(new ApiError(400, "passkey_failed"))).toBe("passkey_failed");
    expect(passkeyErrorCode({ name: "NotAllowedError" })).toBe("passkey_cancelled");
    expect(passkeyErrorCode({ code: "ERROR_CEREMONY_ABORTED" })).toBe("passkey_cancelled");
    expect(passkeyErrorCode({ code: "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" })).toBe("passkey_exists");
    expect(passkeyErrorCode({ name: "SecurityError" })).toBe("passkey_unsupported");
    expect(passkeyErrorCode(new Error("?"))).toBe("passkey_failed");
    for (const code of ["passkey_cancelled", "passkey_exists", "passkey_unsupported", "passkey_failed"])
      expect(errorText(code)).not.toBe(t("errors.error"));
  });

  it("name a new passkey after its device", () => {
    expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("Windows");
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe("Mac");
    expect(deviceName("curl/8")).toBe("Passkey");
  });
});
