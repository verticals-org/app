import { seasonPolicy } from "./policy.ts";
import type {
  EntryStatus,
  EntryWallet,
  RegistrationError,
  RegistrationResult,
  RegistrationStatus,
  SeasonRegistration,
} from "./registration.ts";

const duplicateWallet = "SysvarRent111111111111111111111111111111111";
const fixtureSignature = "1".repeat(64);
export const fixtureWallets: EntryWallet[] = [
  { address: "11111111111111111111111111111111", label: "Demo Wallet A" },
  { address: duplicateWallet, label: "Demo Wallet B (duplicate)" },
].map((wallet) => ({
  ...wallet,
  async signMessage(bytes) {
    if (!new TextDecoder().decode(bytes).includes(wallet.address)) {
      throw new Error("The wallet challenge does not match this demo wallet.");
    }
    return fixtureSignature;
  },
}));

export type FixtureXOutcome = "verified" | "cancelled" | "failed" | "duplicate" | "unverified";

const oauthErrors: Record<Exclude<FixtureXOutcome, "verified">, RegistrationError> = {
  cancelled: "x_cancelled",
  failed: "x_unavailable",
  duplicate: "duplicate_x",
  unverified: "x_unavailable",
};

export type FixtureRegistration = Omit<SeasonRegistration, "startX"> & {
  // The fixture's illustrative clock, in Unix seconds.
  now(): number;
  startX(): ReturnType<SeasonRegistration["startX"]>;
  completeFixtureX(outcome: FixtureXOutcome): Promise<void>;
};

const funding: readonly EntryStatus[] = [
  "registered",
  "funding_pending",
  "funding_confirmed",
  "active",
];

const success = <T>(data: T) => ({ success: true as const, data });

function failure(code: RegistrationError, message: string): RegistrationResult<never> {
  return {
    success: false,
    error: {
      code,
      message,
      retryable: code === "x_unavailable" || code === "oauth_in_progress",
      details: null,
    },
  };
}

export function createFixtureRegistration(
  now = () => seasonPolicy.schedule.opensAt + 3_600,
): FixtureRegistration {
  const { opensAt, closesAt } = seasonPolicy.schedule;
  let challenge: { wallet: string; expiresAt: number } | undefined;
  let session: { wallet: string; expiresAt: number } | undefined;
  let lastError: RegistrationError | null = null;
  let oauthExpiresAt: number | undefined;
  const entries = new Map<string, number>();

  const windowStatus = (): RegistrationStatus["window"] => {
    const at = now();
    return at < opensAt ? "not_open" : at < closesAt ? "open" : "closed";
  };

  const provedWallet = () => (session && now() < session.expiresAt ? session.wallet : null);

  const status = (): RegistrationStatus => {
    const wallet = provedWallet();
    const position = wallet ? entries.get(wallet) : undefined;
    return {
      window: windowStatus(),
      opensAt,
      closesAt,
      step: !wallet ? "wallet_required" : position === undefined ? "x_required" : "registered",
      provedWallet: wallet,
      entryStatus: position === undefined ? null : funding[position]!,
      lastError: wallet ? lastError : null,
    };
  };

  return {
    now,
    async status() {
      const result = status();
      // The fixture plays back successive server reads. The real endpoint is read-only.
      if (result.entryStatus && result.provedWallet) {
        const position = entries.get(result.provedWallet)!;
        entries.set(result.provedWallet, Math.min(position + 1, funding.length - 1));
      }
      return success(result);
    },
    async challenge({ wallet }) {
      session = undefined;
      lastError = null;
      oauthExpiresAt = undefined;
      const expiresAt = now() + 300;
      challenge = { wallet, expiresAt };
      return success({ message: `Season 0 demo wallet proof for ${wallet}`, expiresAt });
    },
    async proof({ signature }) {
      const attempt = challenge;
      challenge = undefined;
      if (!attempt || now() >= attempt.expiresAt || signature !== fixtureSignature) {
        return failure("invalid_wallet_proof", "Wallet proof is invalid or expired.");
      }
      session = { wallet: attempt.wallet, expiresAt: now() + 3_600 };
      return success(status());
    },
    async startX() {
      const wallet = provedWallet();
      if (!wallet) return failure("wallet_proof_required", "Prove wallet control first.");
      const window = windowStatus();
      if (window === "closed") return failure("registration_closed", "Registration is closed.");
      if (window === "not_open")
        return failure("registration_not_open", "Registration has not opened.");
      if (entries.has(wallet))
        return failure("duplicate_wallet", "This wallet already has an entry.");

      oauthExpiresAt = now() + 300;
      lastError = null;
      return success({ authorizationUrl: "#demo-x" });
    },
    async completeFixtureX(outcome) {
      const wallet = provedWallet();
      if (!wallet || oauthExpiresAt === undefined || now() >= oauthExpiresAt) return;
      oauthExpiresAt = undefined;
      const window = windowStatus();
      if (window !== "open") {
        lastError = window === "closed" ? "registration_closed" : "registration_not_open";
      } else if (outcome !== "verified") {
        lastError = oauthErrors[outcome];
      } else if (wallet === duplicateWallet || entries.has(wallet)) {
        // Demo Wallet B simulates a concurrent entry winning before callback commits.
        if (!entries.has(wallet)) entries.set(wallet, 0);
        lastError = "duplicate_wallet";
      } else {
        entries.set(wallet, 0);
      }
    },
  };
}
