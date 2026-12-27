begin;

-- 기존 본인 RLS와 채번 함수를 그대로 사용합니다.
create function public.fn_ymoney_sync_notification_device(p_token text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  caller_srno text;
  existing_device text;
begin
  if coalesce(btrim(p_token), '') = '' then
    raise exception '알림 기기 정보가 없습니다.' using errcode = '22023';
  end if;

  select u.user_srno into caller_srno from public.tb_user u
  where u.user_uuid = auth.uid() and u.use_yn = 'Y' and u.user_srno like 'M%';
  if caller_srno is null then
    raise exception '알림 기기를 등록할 수 없습니다.' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ymoney.push:' || caller_srno, 0));
  -- 켜진 예약을 먼저 잠가 토글 변경과 토큰 저장이 서로 엇갈리지 않게 합니다.
  perform 1 from public.tb_push_schedule s
  where s.user_srno = caller_srno and s.app_cd = 'ymoney' and s.use_yn = 'Y'
    and s.push_payload->>'reminder_kind' in ('daily', 'weekly', 'monthly')
  for share;
  if not found then return; end if;

  select d.device_srno into existing_device from public.tb_user_device d
  where d.user_srno = caller_srno and d.app_cd = 'ymoney'
  order by d.updated_at desc, d.device_srno desc limit 1;

  if existing_device is null then
    insert into public.tb_user_device (device_srno, user_srno, app_cd, push_cd, push_token, platform, use_yn)
    values (public.fn_next_device_srno(), caller_srno, 'ymoney', 'fcm', p_token, 'ios', 'Y');
  else
    update public.tb_user_device
    set push_token = p_token, push_cd = 'fcm', platform = 'ios', use_yn = 'Y', updated_at = now()
    where device_srno = existing_device and user_srno = caller_srno and app_cd = 'ymoney';
  end if;
end;
$$;

revoke all on function public.fn_ymoney_sync_notification_device(text) from public, anon, authenticated;
grant execute on function public.fn_ymoney_sync_notification_device(text) to authenticated;

commit;
