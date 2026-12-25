import { getSessionForApi } from '@/lib/auth';
import { ownsEvent } from '@/lib/access';
import { boothFeeLamports } from '@/lib/boothFee';
import { dbErrorResponse, isDuplicate, reportError, serverError } from '@/lib/apiError';
import { supabaseAdmin } from '@/lib/supabase';
import { isValidUuid } from '@/lib/uuid';
import { NextResponse } from 'next/server';
import { getConnection, getEscrowPublicKey, PaymentVerificationError, verifyEscrowTransfer } from '@/lib/solana';

const VENDOR_TYPES = ['food', 'game', 'merch', 'ride'] as const;

export async function GET(request: Request) {
  try {
    const { auth } = await getSessionForApi();
    if (!auth) {
      return NextResponse.json(
        { error: 'Not authenticated' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    const eventIdParam = searchParams.get('eventId') ?? undefined;

    // Vendor "my applications": no eventId → return all applications for this vendor with event info
    if (!eventIdParam || !isValidUuid(eventIdParam)) {
      if (!auth.roles.includes('vendor')) {
        return NextResponse.json(
          { error: 'Valid eventId (UUID) is required' },
          { status: 400 }
        );
      }
      const { data: vendorRows, error: vendorError } = await supabaseAdmin
        .from('vendors')
        .select(`
          *,
          event:events(id, name, date, location)
        `)
        .eq('user_id', auth.user.sub)
        .order('created_at', { ascending: false });

      if (vendorError) {
        return serverError('GET /api/vendors', vendorError, 'Failed to load applications');
      }
      return NextResponse.json({ vendors: vendorRows ?? [] });
    }

    const eventId = eventIdParam;
    // The event's owner sees every application; anyone else sees only their own.
    let query = supabaseAdmin.from('vendors').select('*').eq('event_id', eventId);
    if (!(await ownsEvent(eventId, auth.user.sub))) {
      query = query.eq('user_id', auth.user.sub);
    }
    const { data, error } = await query.order('created_at', { ascending: true });

    if (error) {
      return serverError('GET /api/vendors', error, 'Failed to load applications');
    }

    return NextResponse.json({ vendors: data ?? [] });
  } catch (err) {
    return serverError('GET /api/vendors', err, 'Failed to load applications');
  }
}

function alreadyAppliedResponse() {
  return NextResponse.json(
    { error: 'You have already applied to this event.' },
    { status: 409 }
  );
}

/**
 * The vendor sent a payment but no application was saved for it. Report the
 * signature and show it to the vendor, so the money can be traced and refunded.
 */
function unusedPaymentResponse(
  reason: string,
  status: number,
  payment: { txSignature: string; walletAddress: string; eventId: string },
  cause?: unknown
) {
  reportError('escrow-unused-payment', cause ?? new Error(reason), payment);
  return NextResponse.json(
    {
      error: `${reason} Do not pay again. If you were charged, contact support with this payment reference: ${payment.txSignature}`,
    },
    { status }
  );
}

export async function POST(request: Request) {
  try {
    const { auth } = await getSessionForApi();
    if (!auth) {
      return NextResponse.json(
        { error: 'Not authenticated' },
        { status: 401 }
      );
    }
    if (!auth.roles.includes('vendor')) {
      return NextResponse.json(
        { error: 'Vendor role required' },
        { status: 403 }
      );
    }
    const userId = auth.user.sub;

    const body = await request.json().catch(() => ({}));
    if (typeof body !== 'object' || body === null) {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }

    const eventId = body.eventId;
    if (!isValidUuid(eventId)) {
      return NextResponse.json(
        { error: 'Valid eventId (UUID) is required' },
        { status: 400 }
      );
    }

    const vendorType = body.vendorType;
    if (
      typeof vendorType !== 'string' ||
      !VENDOR_TYPES.includes(vendorType as (typeof VENDOR_TYPES)[number])
    ) {
      return NextResponse.json(
        { error: 'vendorType must be one of: food, game, merch, ride' },
        { status: 400 }
      );
    }

    const boothName = body.boothName;
    if (typeof boothName !== 'string' || !boothName.trim()) {
      return NextResponse.json(
        { error: 'boothName is required and must be a non-empty string' },
        { status: 400 }
      );
    }

    const eventCheck = await supabaseAdmin
      .from('events')
      .select('id, default_booth_fee')
      .eq('id', eventId)
      .single();
    if (eventCheck.error || !eventCheck.data) {
      return NextResponse.json(
        { error: 'Event not found' },
        { status: 404 }
      );
    }

    const description =
      typeof body.description === 'string' ? body.description : null;
    let spaceNeeded = 1;
    if (typeof body.spaceNeeded === 'number' && Number.isInteger(body.spaceNeeded) && body.spaceNeeded >= 1) {
      spaceNeeded = body.spaceNeeded;
    }
    const powerNeeded = Boolean(body.powerNeeded);

    // --- Escrow payment fields ---
    const txSignature = typeof body.txSignature === 'string' ? body.txSignature : null;
    const walletAddress = typeof body.walletAddress === 'string' ? body.walletAddress : null;
    if (txSignature && !walletAddress) {
      return NextResponse.json(
        { error: 'walletAddress is required with txSignature' },
        { status: 400 }
      );
    }
    const payment = txSignature && walletAddress ? { txSignature, walletAddress, eventId } : null;

    // The event sets the fee, never the request.
    let boothFee = boothFeeLamports(eventCheck.data.default_booth_fee);

    const { data: existing, error: existingError } = await supabaseAdmin
      .from('vendors')
      .select('id, escrow_tx')
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .limit(1);
    if (existingError) {
      if (payment) {
        return unusedPaymentResponse('Your application could not be saved.', 500, payment, existingError);
      }
      return serverError('POST /api/vendors', existingError, 'Failed to submit application');
    }
    if (existing.length > 0) {
      // A repeat of the request that already saved this payment is not a second payment.
      if (!payment || existing[0].escrow_tx === payment.txSignature) return alreadyAppliedResponse();
      return unusedPaymentResponse('You have already applied to this event.', 409, payment);
    }

    // Verify the on-chain transaction if provided
    if (payment) {
      try {
        const connection = getConnection();
        const escrowPubkey = getEscrowPublicKey();
        // Store what was really paid, because that is what a refund sends back.
        boothFee = await verifyEscrowTransfer(connection, {
          signature: payment.txSignature,
          payer: payment.walletAddress,
          expectedLamports: boothFee,
          escrowWallet: escrowPubkey,
        });
      } catch (verifyErr) {
        if (verifyErr instanceof PaymentVerificationError) {
          return unusedPaymentResponse(`Payment could not be verified: ${verifyErr.message}`, 400, payment);
        }
        return unusedPaymentResponse(
          'Could not reach the Solana network to verify your payment.', 502, payment, verifyErr
        );
      }
    }

    const { data, error } = await supabaseAdmin
      .from('vendors')
      .insert({
        event_id: eventId,
        user_id: userId,
        booth_name: boothName.trim(),
        vendor_type: vendorType,
        description,
        space_needed: spaceNeeded,
        power_needed: powerNeeded,
        booth_fee: boothFee,
        payment_status: payment ? 'escrowed' : 'unpaid',
        payment_tx: payment?.txSignature ?? null,
        escrow_tx: payment?.txSignature ?? null,
        wallet_address: walletAddress,
      })
      .select()
      .single();

    if (error) {
      if (isDuplicate(error, 'vendors_one_application_per_payment')) {
        return NextResponse.json(
          { error: 'This payment was already used for an application.' },
          { status: 409 }
        );
      }
      if (isDuplicate(error, 'vendors_one_application_per_event')) {
        return payment
          ? unusedPaymentResponse('You have already applied to this event.', 409, payment)
          : alreadyAppliedResponse();
      }
      if (payment) {
        return unusedPaymentResponse('Your application could not be saved.', 500, payment, error);
      }
      return dbErrorResponse('POST /api/vendors', error, 'Failed to submit application');
    }

    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    return serverError('POST /api/vendors', err, 'Failed to submit application');
  }
}
