import { isDuplicate } from './apiError';
import { supabaseAdmin } from './supabase';

type NewLayout = {
  image: string;
  mimeType: string;
  safetyNotes: string[];
  reasoning: string;
};

/**
 * Save a layout and make it the event's active one. It is stored as inactive
 * first, so a failed insert never leaves the event without its current layout.
 */
export async function saveActiveLayout(eventId: string, layout: NewLayout): Promise<{ id: string }> {
  const { image, mimeType, safetyNotes, reasoning } = layout;
  const { data, error } = await supabaseAdmin
    .from('layouts')
    .insert({
      event_id: eventId,
      layout_data: { image, mimeType, safetyNotes },
      reasoning,
      is_active: false,
    })
    .select('id')
    .single();
  if (error) throw error;

  // Another request can activate its layout between these two updates. The
  // database allows one active layout per event, so try again if that happens.
  for (let attempt = 1; ; attempt++) {
    const { error: deactivateError } = await supabaseAdmin
      .from('layouts')
      .update({ is_active: false })
      .eq('event_id', eventId)
      .eq('is_active', true);
    if (deactivateError) throw deactivateError;

    const { error: activateError } = await supabaseAdmin
      .from('layouts')
      .update({ is_active: true })
      .eq('id', data.id);
    if (!activateError) return { id: data.id };
    if (attempt >= 3 || !isDuplicate(activateError, 'layouts_one_active_per_event')) {
      throw activateError;
    }
  }
}
