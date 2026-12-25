import { getSessionForApi } from '@/lib/auth';
import { ownsEvent } from '@/lib/access';
import { dbErrorResponse, serverError } from '@/lib/apiError';
import { supabaseAdmin } from '@/lib/supabase';
import { isValidUuid } from '@/lib/uuid';
import { NextResponse } from 'next/server';

/**
 * Full event detail, including vendor applications and payment data.
 * Only the event's owner can read it; everyone else gets the same 404 as for
 * an event that does not exist.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { auth } = await getSessionForApi();
    if (!auth) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: 'Invalid event id' },
        { status: 400 }
      );
    }

    if (!(await ownsEvent(id, auth.user.sub))) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const [eventResult, vendorsResult, layoutResult] = await Promise.all([
      supabaseAdmin.from('events').select('*').eq('id', id).single(),
      supabaseAdmin
        .from('vendors')
        .select('*')
        .eq('event_id', id)
        .order('created_at', { ascending: true }),
      supabaseAdmin
        .from('layouts')
        .select('*')
        .eq('event_id', id)
        .eq('is_active', true)
        .maybeSingle(),
    ]);

    if (eventResult.error) {
      if (eventResult.error.code === 'PGRST116') {
        return NextResponse.json(
          { error: 'Event not found' },
          { status: 404 }
        );
      }
      return serverError('GET /api/events/[id]', eventResult.error, 'Failed to load event');
    }

    if (vendorsResult.error) {
      return serverError('GET /api/events/[id]', vendorsResult.error, 'Failed to load event');
    }

    if (layoutResult.error) {
      return serverError('GET /api/events/[id]', layoutResult.error, 'Failed to load event');
    }

    const event = eventResult.data;
    const vendors = vendorsResult.data ?? [];
    const layout = layoutResult.data;

    const stats = {
      totalVendors: vendors.length,
      approved: vendors.filter((v) => v.status === 'approved').length,
      pending: vendors.filter((v) => v.status === 'pending').length,
      rejected: vendors.filter((v) => v.status === 'rejected').length,
      escrowed: vendors.filter((v) => v.payment_status === 'escrowed').length,
      paid: vendors.filter((v) => v.payment_status === 'confirmed').length,
      refunded: vendors.filter((v) => v.payment_status === 'refunded').length,
      totalRevenue: vendors
        .filter((v) => v.payment_status === 'confirmed')
        .reduce((sum, v) => sum + Number(v.booth_fee ?? 0), 0),
      totalEscrowed: vendors
        .filter((v) => v.payment_status === 'escrowed')
        .reduce((sum, v) => sum + Number(v.booth_fee ?? 0), 0),
      layoutStatus: layout ? 'generated' as const : 'none' as const,
      safetyFlagsCount: layout?.layout_data?.safetyNotes?.length ?? 0,
    };

    return NextResponse.json({
      event,
      vendors,
      layout: layout ?? null,
      stats,
    });
  } catch (err) {
    return serverError('GET /api/events/[id]', err, 'Failed to load event');
  }
}

const ALLOWED_UPDATE_KEYS = [
  'name',
  'date',
  'location',
  'expected_attendance',
  'venue_width',
  'venue_height',
  'description',
  'organizer_wallet',
  'default_booth_fee',
  'venue_lat',
  'venue_lng',
  'venue_bounds',
  'venue_metrics',
  'drawn_shapes',
  'attractions',
] as const;

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { auth } = await getSessionForApi();
    if (!auth) {
      return NextResponse.json(
        { error: 'Not authenticated' },
        { status: 401 }
      );
    }
    if (!auth.roles.includes('organizer')) {
      return NextResponse.json(
        { error: 'Organizer role required' },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    if (!isValidUuid(id)) {
      return NextResponse.json(
        { error: 'Invalid event id' },
        { status: 400 }
      );
    }

    const body = await request.json().catch(() => ({}));
    if (typeof body !== 'object' || body === null) {
      return NextResponse.json(
        { error: 'Invalid request body' },
        { status: 400 }
      );
    }

    if (!(await ownsEvent(id, auth.user.sub))) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const update: Record<string, unknown> = {};
    for (const key of ALLOWED_UPDATE_KEYS) {
      if (key in body && body[key] !== undefined) {
        update[key] = body[key];
      }
    }

    if (Object.keys(update).length === 0) {
      const { data: current } = await supabaseAdmin
        .from('events')
        .select('*')
        .eq('id', id)
        .single();
      return NextResponse.json(current);
    }

    const { data, error } = await supabaseAdmin
      .from('events')
      .update(update)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      return dbErrorResponse('PUT /api/events/[id]', error, 'Failed to update event');
    }

    return NextResponse.json(data);
  } catch (err) {
    return serverError('PUT /api/events/[id]', err, 'Failed to update event');
  }
}
