import { supabaseAdmin } from './supabase';

/**
 * True when the event exists and belongs to this user. Every route that reads
 * or changes an event's private data must check this: having the organizer role
 * is not enough, because anyone can choose that role at signup.
 */
export async function ownsEvent(eventId: string, userSub: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('events')
    .select('organizer_id')
    .eq('id', eventId)
    .maybeSingle();

  if (error) throw error;
  return data?.organizer_id === userSub;
}
