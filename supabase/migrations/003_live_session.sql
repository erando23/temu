-- GoTrue revokes other Auth sessions when the user changes a password.
-- A previously issued JWT can still be cryptographically valid. Require
-- its live session on every account lookup, including during activation.
create or replace function private.login_account() returns setof private.active_staff
language sql stable security definer set search_path='' as $$
  select s.* from private.active_staff s
  join auth.sessions se on se.user_id=s.id
  where s.id=auth.uid() and se.id::text=auth.jwt()->>'session_id'
    and (se.not_after is null or se.not_after>statement_timestamp())
    and (s.sessions_after is null or se.created_at>s.sessions_after)
$$;
revoke all on function private.login_account() from public,anon,authenticated;
