-- Cron chooses the reminder kind and time. The database enforces Seoul calendar dates.
create or replace function public.fn_ymoney_claim_due_notifications(p_kind text)
returns table (user_srno text, reminder_kind text, local_date date, push_token text, title text, body text)
language sql security invoker set search_path = '' as $$
  with local_clock as (
    select statement_timestamp() at time zone 'Asia/Seoul' as local_now
  ), due as (
    select distinct s.user_srno::text as user_srno, t.reminder_kind,
      c.local_now::date as local_date, d.push_token::text as push_token, t.title, t.body
    from public.tb_push_schedule s
    join public.ymoney_notification_templates t on t.reminder_kind = s.push_payload->>'reminder_kind'
    join public.tb_user u on u.user_srno = s.user_srno and u.use_yn = 'Y'
    join lateral (
      select device.push_token from public.tb_user_device device
      where device.user_srno = s.user_srno and device.app_cd = 'ymoney'
        and device.use_yn = 'Y' and device.push_cd = 'fcm' and btrim(device.push_token) <> ''
      order by device.updated_at desc, device.device_srno desc limit 1
    ) d on true
    cross join local_clock c
    where s.app_cd = 'ymoney' and s.use_yn = 'Y'
      and p_kind in ('daily', 'weekly', 'monthly') and t.reminder_kind = p_kind
      and (t.reminder_kind = 'daily'
        or (t.reminder_kind = 'weekly' and extract(isodow from c.local_now) = 7)
        or (t.reminder_kind = 'monthly' and extract(day from c.local_now) = 1))
  ), claimed as (
    insert into public.ymoney_notification_deliveries (user_srno, reminder_kind, local_date)
    select d.user_srno, d.reminder_kind, d.local_date from due d
    where not exists (select 1 from public.ymoney_notification_deliveries sent
      where sent.user_srno = d.user_srno and sent.reminder_kind = d.reminder_kind and sent.local_date = d.local_date)
    order by d.user_srno, d.reminder_kind
    limit 10
    on conflict do nothing
    returning ymoney_notification_deliveries.user_srno, ymoney_notification_deliveries.reminder_kind, ymoney_notification_deliveries.local_date
  )
  select d.user_srno, d.reminder_kind, d.local_date, d.push_token, d.title, d.body
  from due d join claimed c using (user_srno, reminder_kind, local_date);
$$;

revoke all on function public.fn_ymoney_claim_due_notifications(text) from public, anon, authenticated;
grant execute on function public.fn_ymoney_claim_due_notifications(text) to service_role;
notify pgrst, 'reload schema';
