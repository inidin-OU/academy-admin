/** Console sign-in errors shared by passwords, passkeys and staff routes. */

/** A console authentication failure carrying its public HTTP status and error code. */
export class AuthError extends Error {
  /** `extra`: what the caller needs to act on the error (e.g. what a version still lacks), sent beside the code. */
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}
