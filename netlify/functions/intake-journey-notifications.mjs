import { retryJourneyNotifications } from './intake.mjs';

export default async () => {
  const sent = await retryJourneyNotifications();
  return new Response(JSON.stringify({sent}),{headers:{'content-type':'application/json'}});
};
export const config = { schedule:'*/15 * * * *' };
