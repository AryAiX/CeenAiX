import type { SupabaseClient } from '@supabase/supabase-js';

/** Conversation ids per count query, so a long list does not make the request URL too long. */
const CHUNK_SIZE = 150;

interface ConversationRow {
  id: string;
  facility_id: string | null;
  counterparty_user_id: string | null;
}

/**
 * QA-220: messages sent to this user that are not read yet, across all of their conversations.
 * Uses count queries (the old code downloaded the rows, which stops at 1,000) and skips deleted
 * messages, like the doctor portal (use-doctor-portal-chrome).
 * CLN-06: row-level security returns the clinic's shared threads too; in those only messages from
 * the patient or doctor on the other side count, not a colleague's reply.
 */
export const countUnreadMessages = async (client: SupabaseClient, userId: string): Promise<number> => {
  const { data: conversations, error: conversationsError } = await client
    .from('conversations')
    .select('id, facility_id, counterparty_user_id');
  if (conversationsError) throw conversationsError;

  const rows = (conversations ?? []) as ConversationRow[];
  const clinicThreads = rows.filter((row) => row.facility_id && row.counterparty_user_id && row.counterparty_user_id !== userId);
  const clinicIds = new Set(clinicThreads.map((row) => row.id));
  const directIds = rows.filter((row) => !clinicIds.has(row.id)).map((row) => row.id);

  let total = 0;
  for (let start = 0; start < directIds.length; start += CHUNK_SIZE) {
    const { count, error } = await client
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .in('conversation_id', directIds.slice(start, start + CHUNK_SIZE))
      .neq('sender_id', userId)
      .eq('is_deleted', false)
      .is('read_at', null);
    if (error) throw error;
    total += count ?? 0;
  }
  for (let start = 0; start < clinicThreads.length; start += CHUNK_SIZE) {
    const chunk = clinicThreads.slice(start, start + CHUNK_SIZE);
    const { count, error } = await client
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .in('conversation_id', chunk.map((row) => row.id))
      .in('sender_id', Array.from(new Set(chunk.map((row) => row.counterparty_user_id as string))))
      .eq('is_deleted', false)
      .is('read_at', null);
    if (error) throw error;
    total += count ?? 0;
  }
  return total;
};

/**
 * QA-224: the user's unread notifications (sidebar badge and top-bar bell). A count query, so it
 * does not download the rows (which stops at 1,000).
 */
export const countUnreadNotifications = async (client: SupabaseClient, userId: string): Promise<number> => {
  const { count, error } = await client
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_read', false)
    .eq('is_deleted', false);
  if (error) throw error;
  return count ?? 0;
};
