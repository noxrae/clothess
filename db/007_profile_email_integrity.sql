-- ===================================================================
-- Purestance — migration 007
-- profiles.email is a mirror of auth.users.email. Nobody should write
-- it directly, including staff.
--
-- Found by probing the live database: migration 005 stops a CUSTOMER
-- rewriting their own profiles.email, but an admin or staff account
-- could still PATCH it to anything. auth.users was unchanged, so the
-- column silently stopped matching the address the person actually
-- signs in with — the customers screen would show one address while
-- password resets went to another, with nothing flagging the mismatch.
--
-- It was never a privilege escalation: the role guard is separate and
-- still holds. It is a data-integrity hole, and the column has one
-- legitimate writer — the triggers that copy auth.users.
--
-- Safe to re-run.
-- ===================================================================

create or replace function guard_profile_role()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Role changes: admins only. auth.uid() is null in the SQL editor and
  -- for the service role, which is how the first admin is ever created.
  if new.role is distinct from old.role then
    if auth.uid() is null then
      return new;
    end if;
    if not is_admin() then
      raise exception 'Only an administrator may change an account role'
        using errcode = '42501';
    end if;
  end if;

  -- Email is a mirror column. Any write through the API is ignored
  -- rather than rejected, so an ordinary profile save still succeeds.
  -- sync_profile_email() and handle_new_user() run as the definer with
  -- auth.uid() null, so the triggers that copy auth.users still work.
  if new.email is distinct from old.email and auth.uid() is not null then
    new.email := old.email;
  end if;

  return new;
end $$;

-- The trigger itself is unchanged and already attached by db/003 under
-- the name `guard_profile_role`; replacing the function above is enough.
-- Recreate it under that same name only if it is missing, so this never
-- leaves two triggers running the same function twice per update.
do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'guard_profile_role'
       and tgrelid = 'public.profiles'::regclass
  ) then
    create trigger guard_profile_role
      before update on profiles
      for each row execute function guard_profile_role();
  end if;
end $$;
