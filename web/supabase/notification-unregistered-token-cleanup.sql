begin;

-- Match the exact token sent to FCM so replacing it during dispatch is safe.
create or replace function public.fn_ymoney_remove_unregistered_push_token(p_user_srno text, p_token text)
returns void
language sql security invoker set search_path = '' as $$
  delete from public.tb_user_device d
  where d.user_srno = p_user_srno
    and d.app_cd = 'ymoney'
    and d.push_cd = 'fcm'
    and d.push_token = p_token
    and btrim(p_token) <> '';
$$;

revoke all on function public.fn_ymoney_remove_unregistered_push_token(text, text) from public, anon, authenticated;
grant execute on function public.fn_ymoney_remove_unregistered_push_token(text, text) to service_role;
notify pgrst, 'reload schema';

commit;
