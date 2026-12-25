import {
  PublicKey,
  SendTransactionError,
  SystemProgram,
  Transaction,
  type Connection,
} from '@solana/web3.js';
import bs58 from 'bs58';
import { NextResponse } from 'next/server';
import { reportError, serverError } from './apiError';
import { getSessionForApi } from './auth';
import { getConnection, getEscrowKeypair } from './solana';
import { supabaseAdmin } from './supabase';
import { isValidUuid } from './uuid';

/**
 * Approve or reject a vendor application, paying the escrowed fee to the
 * organizer or back to the vendor.
 *
 * Money must move at most once, even with double-clicks, an approve racing a
 * reject, or a crash halfway. So the order is always:
 *
 *   1. Sign the payout. This fixes its signature, but nothing is sent yet.
 *   2. Claim the application: one update that only succeeds while it is still
 *      pending, and saves the decision and the signature together.
 *   3. Send the payout. Only the request that won step 2 gets here.
 *   4. Record the result.
 *
 * If a request dies after step 2, the application is left decided but still
 * "escrowed". Making the same decision again looks up the saved signature and
 * finishes the job. It never sends a second payout: if the first one can no
 * longer land, the application goes back to pending.
 */

type Decision = 'approved' | 'rejected';

type VendorRow = {
  id: string;
  status: string;
  payment_status: string;
  booth_fee: number | null;
  wallet_address: string | null;
  payment_tx: string | null;
  escrow_tx: string | null;
  payout_last_valid_block: number | null;
  event: { organizer_id: string; organizer_wallet: string | null } | null;
};

const PAID_STATUS = { approved: 'confirmed', rejected: 'refunded' } as const;

const POLL_MS = 2000;
const MAX_WAIT_MS = 40_000;
/** Extra blocks to wait past a payout's expiry, in case an RPC node is behind. */
const EXPIRY_MARGIN_BLOCKS = 150;

function errorJson(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

/** Update the application only if it is still in the expected state. Null means it was not. */
async function updateIf(
  id: string,
  expected: Record<string, string>,
  changes: Record<string, unknown>,
) {
  const { data, error } = await supabaseAdmin
    .from('vendors')
    .update(changes)
    .match({ id, ...expected })
    .select();
  if (error) throw error;
  return data[0] ?? null;
}

type PayoutState = 'landed' | 'never-landed' | 'unknown';

async function checkPayout(
  connection: Connection,
  signature: string,
  lastValidBlock: number,
): Promise<PayoutState> {
  // Read the height first: if the payout had expired by then, a later "not found" is final.
  const height = await connection.getBlockHeight('finalized');
  const { value } = await connection.getSignatureStatuses([signature], {
    searchTransactionHistory: true,
  });
  const status = value[0];
  if (status) {
    if (status.confirmationStatus === 'processed') return 'unknown';
    return status.err ? 'never-landed' : 'landed';
  }
  return height > lastValidBlock + EXPIRY_MARGIN_BLOCKS ? 'never-landed' : 'unknown';
}

/** Find out what happened to a payout and save it. Sends nothing. */
async function finishPayout(
  vendor: VendorRow,
  decision: Decision,
  signature: string,
  lastValidBlock: number,
  maxWaitMs: number,
): Promise<NextResponse> {
  const connection = getConnection();
  const deadline = Date.now() + maxWaitMs;
  let state: PayoutState = 'unknown';
  let lastError: unknown = null;

  for (;;) {
    try {
      state = await checkPayout(connection, signature, lastValidBlock);
      lastError = null;
    } catch (err) {
      lastError = err; // The network may recover before the deadline.
    }
    if (state !== 'unknown' || Date.now() + POLL_MS > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }

  if (state === 'unknown') {
    reportError('escrow-payout-unknown', lastError ?? new Error('Payout not confirmed in time'), {
      vendorId: vendor.id,
      signature,
    });
    return errorJson(
      'The payment has not been confirmed yet. Wait a few minutes, then use "Finish payment" to check it. It will not be sent twice.',
      502,
    );
  }

  if (state === 'never-landed') return releaseClaim(vendor, decision, signature);

  try {
    const saved = await updateIf(
      vendor.id,
      { status: decision, payment_tx: signature },
      { payment_status: PAID_STATUS[decision], payout_last_valid_block: null },
    );
    if (saved) return NextResponse.json(saved);
    return errorJson('This application was changed by another request. Reload to see it.', 409);
  } catch (err) {
    reportError('escrow-payout-unrecorded', err, { vendorId: vendor.id, signature });
    return errorJson(
      'The payment was sent but could not be recorded. Use "Finish payment" to record it. It will not be sent twice.',
      500,
    );
  }
}

/** The payout did not happen and no longer can, so put the application back to pending. */
async function releaseClaim(vendor: VendorRow, decision: Decision, signature: string) {
  await updateIf(
    vendor.id,
    { status: decision, payment_tx: signature },
    { status: 'pending', payment_tx: vendor.escrow_tx, payout_last_valid_block: null },
  );
  return errorJson('The payment did not go through and no money moved. You can try again.', 502);
}

async function payAndDecide(vendor: VendorRow, decision: Decision): Promise<NextResponse> {
  const recipient =
    decision === 'approved' ? vendor.event?.organizer_wallet : vendor.wallet_address;
  if (!recipient) {
    return errorJson(
      decision === 'approved'
        ? 'Organizer wallet not configured for this event. Connect your wallet in the dashboard first.'
        : 'This application has no wallet address to refund.',
      400,
    );
  }
  if (!vendor.booth_fee) return errorJson('This application has no recorded payment amount.', 400);

  let toPubkey: PublicKey;
  try {
    toPubkey = new PublicKey(recipient);
  } catch {
    return errorJson('The saved wallet address is not valid.', 400);
  }

  // 1. Sign, without sending.
  const connection = getConnection();
  const escrow = getEscrowKeypair();
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  const transaction = new Transaction({
    feePayer: escrow.publicKey,
    blockhash,
    lastValidBlockHeight,
  }).add(
    SystemProgram.transfer({
      fromPubkey: escrow.publicKey,
      toPubkey,
      lamports: Number(vendor.booth_fee),
    }),
  );
  transaction.sign(escrow);
  const signature = bs58.encode(transaction.signature!);

  // 2. Claim. A request that loses this race stops here and sends nothing.
  const claimed = await updateIf(
    vendor.id,
    { status: 'pending', payment_status: 'escrowed' },
    { status: decision, payment_tx: signature, payout_last_valid_block: lastValidBlockHeight },
  );
  if (!claimed) return alreadyDecided();

  // 3. Send.
  try {
    await connection.sendRawTransaction(transaction.serialize(), {
      preflightCommitment: 'confirmed',
    });
  } catch (err) {
    reportError('escrow-payout-send', err, { vendorId: vendor.id, signature });
    // The node answered and refused it, so it was never broadcast. Any other error,
    // such as a timeout, may have happened after it was sent, so go and look.
    const refused =
      err instanceof SendTransactionError && !/already been processed/i.test(err.message);
    if (refused) return releaseClaim(vendor, decision, signature);
  }

  // 4. Record.
  return finishPayout(vendor, decision, signature, lastValidBlockHeight, MAX_WAIT_MS);
}

function alreadyDecided() {
  return errorJson('This application has already been decided. Reload to see it.', 409);
}

export async function decideApplication(id: string, decision: Decision): Promise<NextResponse> {
  const verb = decision === 'approved' ? 'approve' : 'reject';
  try {
    const { auth } = await getSessionForApi();
    if (!auth) return errorJson('Not authenticated', 401);
    if (!auth.roles.includes('organizer')) return errorJson('Organizer role required', 403);
    if (!isValidUuid(id)) return errorJson('Invalid vendor id', 400);

    const { data, error } = await supabaseAdmin
      .from('vendors')
      .select('*, event:events(organizer_id, organizer_wallet)')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;

    // Only the organizer who owns the event may decide. Others get the same 404
    // as for a vendor that does not exist.
    const vendor = data as VendorRow | null;
    if (!vendor || vendor.event?.organizer_id !== auth.user.sub) {
      return errorJson('Vendor not found', 404);
    }

    if (vendor.status === 'pending') {
      if (vendor.payment_status === 'escrowed') return await payAndDecide(vendor, decision);
      const updated = await updateIf(
        id,
        { status: 'pending', payment_status: vendor.payment_status },
        { status: decision },
      );
      return updated ? NextResponse.json(updated) : alreadyDecided();
    }

    // Decided, but an earlier request stopped before the payout was recorded.
    if (
      vendor.status === decision &&
      vendor.payment_status === 'escrowed' &&
      vendor.payment_tx &&
      vendor.payout_last_valid_block
    ) {
      return await finishPayout(
        vendor, decision, vendor.payment_tx, vendor.payout_last_valid_block, 0,
      );
    }
    return alreadyDecided();
  } catch (err) {
    return serverError(`PUT /api/vendors/[id]/${verb}`, err, `Failed to ${verb} vendor`);
  }
}
