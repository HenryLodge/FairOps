import { decideApplication } from '@/lib/decideApplication';

// Confirming a payment on Solana can take a while.
export const maxDuration = 60;

export async function PUT(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  return decideApplication(id, 'approved');
}
