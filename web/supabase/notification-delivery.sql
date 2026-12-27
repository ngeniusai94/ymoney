begin;

create table public.ymoney_notification_templates (
  reminder_kind text primary key check (reminder_kind in ('daily', 'weekly', 'monthly')),
  title text not null check (btrim(title) <> ''),
  body text not null check (btrim(body) <> '')
);
insert into public.ymoney_notification_templates values
  ('daily', '매일 기록 알림', '오늘의 지출내역을 기록하세요'),
  ('weekly', '매주 기록 알림', '이번주 지출내역을 확인하세요'),
  ('monthly', '매월 기록 알림', '이번달 지출내역을 정산하세요');

-- 사용자별·알림 종류별 하루 한 번만 발송 대상으로 확보합니다. 토큰은 기록하지 않습니다.
create table public.ymoney_notification_deliveries (
  user_srno text not null,
  reminder_kind text not null,
  local_date date not null,
  status text not null default 'claimed' check (status in ('claimed', 'sent', 'failed')),
  primary key (user_srno, reminder_kind, local_date)
);

alter table public.ymoney_notification_templates enable row level security;
alter table public.ymoney_notification_deliveries enable row level security;
revoke all on public.ymoney_notification_templates, public.ymoney_notification_deliveries from public, anon, authenticated;
grant select on public.ymoney_notification_templates to service_role;
grant select, insert, update on public.ymoney_notification_deliveries to service_role;

create function public.fn_ymoney_claim_due_notifications()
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
      and s.push_send_tm in (
        to_char(c.local_now, 'HH24MI'),
        to_char(c.local_now - interval '1 minute', 'HH24MI'),
        to_char(c.local_now - interval '2 minutes', 'HH24MI')
      )
      and c.local_now::date = (c.local_now - interval '2 minutes')::date
      and (t.reminder_kind = 'daily'
        or (t.reminder_kind = 'weekly' and extract(isodow from c.local_now) = 7)
        or (t.reminder_kind = 'monthly' and extract(day from c.local_now + interval '1 day') = 1))
  ), claimed as (
    insert into public.ymoney_notification_deliveries (user_srno, reminder_kind, local_date)
    select d.user_srno, d.reminder_kind, d.local_date from due d
    where not exists (select 1 from public.ymoney_notification_deliveries sent
      where sent.user_srno = d.user_srno and sent.reminder_kind = d.reminder_kind and sent.local_date = d.local_date)
    order by d.user_srno, d.reminder_kind
    limit 50
    on conflict do nothing
    returning ymoney_notification_deliveries.user_srno, ymoney_notification_deliveries.reminder_kind, ymoney_notification_deliveries.local_date
  )
  select d.user_srno, d.reminder_kind, d.local_date, d.push_token, d.title, d.body
  from due d join claimed c using (user_srno, reminder_kind, local_date);
$$;
revoke all on function public.fn_ymoney_claim_due_notifications() from public, anon, authenticated;
grant execute on function public.fn_ymoney_claim_due_notifications() to service_role;

commit;
