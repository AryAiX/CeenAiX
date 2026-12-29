import { useEffect, useMemo, useState } from 'react';
import { loadMessageAttachments, type MessageAttachment } from '../lib/message-attachments';

/**
 * QA-622 / B-D02: the files of the open conversation, by message id. Reloads when the list of
 * messages changes (a new message, or the scan result after a refresh).
 */
export function useMessageAttachments(
  conversationId: string | null | undefined,
  messageIds: string[]
): Record<string, MessageAttachment[]> {
  const [attachments, setAttachments] = useState<MessageAttachment[]>([]);
  const messageKey = messageIds.join(',');

  useEffect(() => {
    let cancelled = false;
    if (!conversationId || !messageKey) {
      setAttachments([]);
      return;
    }
    loadMessageAttachments(conversationId)
      .then((rows) => {
        if (!cancelled) setAttachments(rows);
      })
      .catch(() => {
        // Files are an extra on top of the messages: if they cannot load, the messages still show.
        if (!cancelled) setAttachments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, messageKey]);

  return useMemo(() => {
    const byMessage: Record<string, MessageAttachment[]> = {};
    for (const attachment of attachments) {
      (byMessage[attachment.message_id] ??= []).push(attachment);
    }
    return byMessage;
  }, [attachments]);
}
