/** Booth fee in lamports (0.1 SOL) for events that have not set their own. */
export const DEFAULT_BOOTH_FEE_LAMPORTS = 100_000_000;

/** What a vendor pays to apply to an event. The form and the API must agree on this. */
export function boothFeeLamports(eventFee: number | null | undefined): number {
  return eventFee && eventFee > 0 ? eventFee : DEFAULT_BOOTH_FEE_LAMPORTS;
}
