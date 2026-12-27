begin;

-- 결제 유형별 원장 재분류용 이름은 가계부 안에서 하나만 허용합니다.
create unique index mon_payment_method_fallback_per_ledger
  on ymoney.tb_mon_payment_method (ledger_id, method_type)
  where (method_type = 'CARD' and method_name = '기타 카드')
     or (method_type = 'CASH' and method_name = '기타 현금');

create function ymoney.fn_mon_protect_fallback_payment_method()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if ((old.method_type = 'CARD' and old.method_name = '기타 카드')
      or (old.method_type = 'CASH' and old.method_name = '기타 현금'))
    and (new.method_name is distinct from old.method_name
      or new.ledger_id is distinct from old.ledger_id
      or new.method_type is distinct from old.method_type or new.is_active is not true)
  then raise exception '기본 결제수단의 이름이나 유형, 사용 상태는 변경할 수 없습니다.'; end if;
  return new;
end;
$$;
revoke all on function ymoney.fn_mon_protect_fallback_payment_method() from public, anon, authenticated;
create trigger protect_mon_fallback_payment_method before update on ymoney.tb_mon_payment_method
  for each row execute function ymoney.fn_mon_protect_fallback_payment_method();

-- 앱과 기존 미사용 정리가 공유합니다. 브라우저에서 직접 호출할 수 없습니다.
create function ymoney.fn_mon_remove_payment_method(p_ledger_id bigint, p_payment_method_id bigint)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  target ymoney.tb_mon_payment_method%rowtype;
  fallback_name text;
  fallback_id bigint;
  moved_count integer := 0;
begin
  perform 1 from ymoney.tb_mon_ledger where ledger_id = p_ledger_id for no key update;
  select * into target from ymoney.tb_mon_payment_method
  where ledger_id = p_ledger_id and payment_method_id = p_payment_method_id for update;
  if not found then raise exception '삭제할 결제수단을 찾을 수 없습니다.'; end if;

  case target.method_type
    when 'CARD' then fallback_name := '기타 카드';
    when 'CASH' then fallback_name := '기타 현금';
    else raise exception '지원하지 않는 결제수단 유형입니다.';
  end case;
  if target.method_name = fallback_name then
    raise exception '원장 보존용 기본 결제수단은 삭제할 수 없습니다.';
  end if;

  if exists (
    select 1 from ymoney.tb_mon_transaction
    where ledger_id = p_ledger_id and payment_method_id = p_payment_method_id
  ) then
    insert into ymoney.tb_mon_payment_method
      (ledger_id, method_type, method_name, sort_order, is_active)
    values (p_ledger_id, target.method_type, fallback_name, target.sort_order, true)
    on conflict (ledger_id, method_type)
      where (method_type = 'CARD' and method_name = '기타 카드')
         or (method_type = 'CASH' and method_name = '기타 현금')
    do update set is_active = true
    returning payment_method_id into fallback_id;

    -- 금액·날짜·메모·삭제 상태를 유지하고 결제수단 참조만 바꿉니다.
    update ymoney.tb_mon_transaction set payment_method_id = fallback_id
    where ledger_id = p_ledger_id and payment_method_id = p_payment_method_id;
    get diagnostics moved_count = row_count;
  end if;

  -- 예상하지 못한 가계부의 참조가 있다면 FK가 차단하고 작업 전체가 롤백됩니다.
  delete from ymoney.tb_mon_payment_method where payment_method_id = p_payment_method_id;
  return moved_count;
end;
$$;
revoke all on function ymoney.fn_mon_remove_payment_method(bigint, bigint) from public, anon, authenticated;

create function ymoney.fn_mon_delete_payment_method(p_ledger_id bigint, p_payment_method_id bigint)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from ymoney.tb_mon_ledger_member lm
    join public.tb_user u on u.user_srno = lm.user_srno
    where lm.ledger_id = p_ledger_id and u.user_uuid = auth.uid() and u.use_yn = 'Y'
  ) then
    raise exception '이 가계부의 결제수단을 삭제할 권한이 없습니다.' using errcode = '42501';
  end if;
  return ymoney.fn_mon_remove_payment_method(p_ledger_id, p_payment_method_id);
end;
$$;
revoke all on function ymoney.fn_mon_delete_payment_method(bigint, bigint) from public, anon, authenticated;
grant execute on function ymoney.fn_mon_delete_payment_method(bigint, bigint) to authenticated;

commit;
