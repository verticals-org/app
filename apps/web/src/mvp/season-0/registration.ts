export type EntryStatus = "registered" | "funding_pending" | "funding_confirmed" | "active";

export const registrationErrorCodes = [
  "bad_request",
  "origin_rejected",
  "invalid_wallet_proof",
  "wallet_proof_required",
  "registration_not_open",
  "registration_closed",
  "duplicate_wallet",
  "duplicate_x",
  "oauth_in_progress",
  "x_cancelled",
  "x_unavailable",
  "x_state_expired",
] as const;

export type RegistrationError = (typeof registrationErrorCodes)[number];

// The registration subset of the frozen VER-148 wire contract.
export type RegistrationStatus = {
  window: "not_open" | "open" | "closed";
  opensAt: number;
  closesAt: number;
  step: "wallet_required" | "x_required" | "registered";
  provedWallet: string | null;
  entryStatus: EntryStatus | null;
  lastError: RegistrationError | null;
};

export type RegistrationResult<T> =
  | { success: true; data: T }
  | {
      success: false;
      error: { code: RegistrationError; message: string; retryable: boolean; details: null };
    };

export type SeasonRegistration = {
  status(): Promise<RegistrationResult<RegistrationStatus>>;
  challenge(input: {
    wallet: string;
  }): Promise<RegistrationResult<{ message: string; expiresAt: number }>>;
  proof(input: { signature: string }): Promise<RegistrationResult<RegistrationStatus>>;
  startX(input: {
    expectedWallet: string;
  }): Promise<RegistrationResult<{ authorizationUrl: string }>>;
};

export class RegistrationRejected extends Error {
  readonly code: RegistrationError;

  constructor(code: RegistrationError, message: string) {
    super(message);
    this.code = code;
  }
}

export function registrationData<T>(result: RegistrationResult<T>): T {
  if (!result.success) throw new RegistrationRejected(result.error.code, result.error.message);
  return result.data;
}

export type EntryWallet = {
  address: string;
  label: string;
  signMessage(message: Uint8Array): Promise<string>;
};
