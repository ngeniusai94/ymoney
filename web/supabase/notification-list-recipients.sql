-- 켜져 있는 알림 예약에서 사용자 번호를 고르고 최신 활성 FCM 기기를 연결합니다.
begin;

create or replace function public.fn_ymoney_list_push_recipients(p_kind text)
returns table (user_srno text, push_token text)
language sql stable security invoker set search_path = '' as $$
  with recipients as (
    select distinct schedule.user_srno
    from public.tb_push_schedule schedule
    where schedule.app_cd = 'ymoney'
      and schedule.use_yn = 'Y'
      and schedule.push_payload->>'reminder_kind' = p_kind
      and p_kind in ('daily', 'weekly', 'monthly')
  )
  select recipient.user_srno::text, device.push_token::text
  from recipients recipient
  join public.tb_user account
    on account.user_srno = recipient.user_srno and account.use_yn = 'Y'
  cross join lateral (
    select registered.push_token
    from public.tb_user_device registered
    where registered.user_srno = recipient.user_srno
      and registered.app_cd = 'ymoney'
      and registered.use_yn = 'Y'
      and registered.push_cd = 'fcm'
      and btrim(registered.push_token) <> ''
    order by registered.updated_at desc, registered.device_srno desc
    limit 1
  ) device;
$$;

revoke all on function public.fn_ymoney_list_push_recipients(text) from public, anon, authenticated;
grant execute on function public.fn_ymoney_list_push_recipients(text) to service_role;
notify pgrst, 'reload schema';

commit;
