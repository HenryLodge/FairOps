/**
 * Solana connection, escrow keypair, and transaction verification for FairOps.
 * Server-side only for keypair and verification; connection config is env-driven.
 */

import {
  Connection,
  Keypair,
  PublicKey,
  type ParsedTransactionWithMeta,
} from "@solana/web3.js";
import bs58 from "bs58";

const RPC_URL =
  process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? "https://api.testnet.solana.com";

/** Solana connection using configured RPC URL. Safe for client or server. */
export function getConnection(): Connection {
  return new Connection(RPC_URL);
}

let escrowKeypair: Keypair | null = null;

/**
 * Load escrow keypair from env (server-only).
 * Supports ESCROW_WALLET_SECRET_KEY as JSON array of numbers or base58 string.
 */
export function getEscrowKeypair(): Keypair {
  if (escrowKeypair) return escrowKeypair;
  const raw = process.env.ESCROW_WALLET_SECRET_KEY;
  if (!raw?.trim()) {
    throw new Error(
      "ESCROW_WALLET_SECRET_KEY is not set. Add the escrow wallet secret (JSON array or base58) to .env.local."
    );
  }
  let secret: Uint8Array;
  const trimmed = raw.trim();
  if (trimmed.startsWith("[")) {
    const arr = JSON.parse(trimmed) as number[];
    if (!Array.isArray(arr) || arr.length !== 64) {
      throw new Error(
        "ESCROW_WALLET_SECRET_KEY must be a JSON array of 64 numbers."
      );
    }
    secret = new Uint8Array(arr);
  } else {
    const decoded = bs58.decode(trimmed);
    if (decoded.length !== 64) {
      throw new Error(
        "ESCROW_WALLET_SECRET_KEY base58 must decode to 64 bytes."
      );
    }
    secret = new Uint8Array(decoded);
  }
  escrowKeypair = Keypair.fromSecretKey(secret);
  return escrowKeypair;
}

/** Escrow wallet public key (derived from keypair). Use for verification and display. */
export function getEscrowPublicKey(): PublicKey {
  return getEscrowKeypair().publicKey;
}

/** The payment itself is missing or wrong, so the message is safe to show the vendor. */
export class PaymentVerificationError extends Error {}

/**
 * How old a payment may be when it is submitted. Applications settled before
 * vendors.escrow_tx existed have no record of their original payment, so this
 * is what stops those old payments from being used again.
 */
const MAX_PAYMENT_AGE_SECONDS = 24 * 60 * 60;

export type VerifyEscrowTransferParams = {
  signature: string;
  /** The wallet that must have sent the payment. Refunds go back to it. */
  payer: string;
  expectedLamports: number;
  escrowWallet: PublicKey;
};

/**
 * Verify that a recent, confirmed transaction moved at least the expected lamports
 * from the payer to the escrow wallet, and return the amount it moved.
 * Retries a few times to handle the delay between client confirmation and server visibility.
 * Throws PaymentVerificationError on a missing, failed, or invalid transaction.
 */
export async function verifyEscrowTransfer(
  connection: Connection,
  params: VerifyEscrowTransferParams
): Promise<number> {
  const { signature, payer, expectedLamports } = params;
  const escrow = params.escrowWallet.toBase58();

  // The escrow wallet signs releases and refunds. Those are not vendor payments.
  if (payer === escrow) {
    throw new PaymentVerificationError("The escrow wallet cannot pay for an application.");
  }

  // Retry up to 5 times (total ~15s) — the transaction may be confirmed on the
  // client side but not yet visible to a different RPC node the server connects to.
  const MAX_RETRIES = 5;
  const RETRY_DELAY_MS = 3000;
  let tx: ParsedTransactionWithMeta | null = null;

  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    tx = await connection.getParsedTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });
    if (tx) break;
    if (attempt < MAX_RETRIES - 1) {
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    }
  }

  if (!tx) {
    throw new PaymentVerificationError(
      "Transaction not found after multiple attempts. It may not have been confirmed yet."
    );
  }

  const meta = tx.meta;
  if (!meta) {
    throw new PaymentVerificationError("Transaction has no metadata.");
  }
  if (meta.err !== null && meta.err !== undefined) {
    throw new PaymentVerificationError(
      `Transaction failed on-chain: ${JSON.stringify(meta.err)}`
    );
  }

  if (!tx.blockTime) {
    throw new PaymentVerificationError("Transaction has no confirmation time yet.");
  }
  if (Date.now() / 1000 - tx.blockTime > MAX_PAYMENT_AGE_SECONDS) {
    throw new PaymentVerificationError("This payment is more than a day old.");
  }

  let paidLamports = 0;
  for (const instruction of tx.transaction.message.instructions) {
    if (!("parsed" in instruction) || instruction.program !== "system") continue;
    const { type, info } = instruction.parsed;
    if (type === "transfer" && info.source === payer && info.destination === escrow) {
      paidLamports += info.lamports;
    }
  }

  if (paidLamports < expectedLamports) {
    throw new PaymentVerificationError(
      `This wallet paid ${paidLamports} lamports into escrow, expected ${expectedLamports}.`
    );
  }

  return paidLamports;
}
