-- Messages: participants could SELECT and INSERT but had no UPDATE or
-- DELETE policy, so marking a conversation read (read_at) was silently
-- denied by RLS — unread badges never cleared. Additive only.
-- UPDATE: any participant of the conversation (covers read_at, edits).
-- DELETE: a member can delete their own messages.

CREATE POLICY "messages_update_participant" ON public.messages
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND (c.participant_1 = auth.uid() OR c.participant_2 = auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = messages.conversation_id
        AND (c.participant_1 = auth.uid() OR c.participant_2 = auth.uid())
    )
  );

CREATE POLICY "messages_delete_own" ON public.messages
  FOR DELETE
  USING (sender_id = auth.uid());
