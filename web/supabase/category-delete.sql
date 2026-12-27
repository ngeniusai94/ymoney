begin;

-- 가계부별 지출 대분류 '기타'는 원장 재분류를 위한 예약 항목입니다.
create unique index mon_category_expense_other_per_ledger
  on ymoney.tb_mon_category (ledger_id)
  where trans_type = 'EXPENSE' and parent_category_id is null and category_name = '기타';

create function ymoney.fn_mon_ensure_other_category(p_ledger_id bigint)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  other_id bigint;
begin
  insert into ymoney.tb_mon_category as c
    (ledger_id, trans_type, category_name, icon_key, sort_order, is_active)
  values (p_ledger_id, 'EXPENSE', '기타', '📦', 5, true)
  on conflict (ledger_id)
    where trans_type = 'EXPENSE' and parent_category_id is null and category_name = '기타'
  do update set is_active = true
  returning c.category_id into other_id;
  return other_id;
end;
$$;
revoke all on function ymoney.fn_mon_ensure_other_category(bigint) from public, anon, authenticated;

-- 이미 만들어진 가계부도 같은 기준 항목을 갖도록 보충합니다.
select ymoney.fn_mon_ensure_other_category(l.ledger_id)
from ymoney.tb_mon_ledger l
where not exists (
  select 1 from ymoney.tb_mon_category c
  where c.ledger_id = l.ledger_id and c.trans_type = 'EXPENSE'
    and c.parent_category_id is null and c.category_name = '기타' and c.is_active
);

create function ymoney.fn_mon_protect_other_category()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.trans_type = 'EXPENSE' and old.parent_category_id is null
    and old.category_name = '기타'
    and (new.category_name is distinct from old.category_name
      or new.ledger_id is distinct from old.ledger_id
      or new.trans_type is distinct from old.trans_type
      or new.parent_category_id is not null or new.is_active is not true)
  then
    raise exception '기본 카테고리 기타는 이름이나 분류 상태를 변경할 수 없습니다.';
  end if;
  return new;
end;
$$;
revoke all on function ymoney.fn_mon_protect_other_category() from public, anon, authenticated;
create trigger protect_mon_other_category before update on ymoney.tb_mon_category
  for each row execute function ymoney.fn_mon_protect_other_category();

-- 앱과 운영 정리가 같은 규칙을 사용합니다. 브라우저에서는 직접 호출할 수 없습니다.
create function ymoney.fn_mon_remove_expense_category(p_ledger_id bigint, p_category_id bigint)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  target ymoney.tb_mon_category%rowtype;
  target_ids bigint[];
  other_id bigint;
  moved_count integer;
begin
  -- 같은 가계부의 삭제를 직렬화합니다. FK 참조가 추가되지 않도록 대상 행도 잠급니다.
  perform 1 from ymoney.tb_mon_ledger where ledger_id = p_ledger_id for no key update;
  select * into target from ymoney.tb_mon_category
  where ledger_id = p_ledger_id and category_id = p_category_id and trans_type = 'EXPENSE'
  for update;
  if not found then raise exception '삭제할 카테고리를 찾을 수 없습니다.'; end if;
  if target.parent_category_id is null and target.category_name = '기타' then
    raise exception '기본 카테고리 기타는 삭제할 수 없습니다.';
  end if;

  select array_agg(locked.category_id) into target_ids
  from (
    select c.category_id from ymoney.tb_mon_category c
    where c.ledger_id = p_ledger_id and c.trans_type = 'EXPENSE'
      and (c.category_id = p_category_id
        or (target.parent_category_id is null and c.parent_category_id = p_category_id))
    order by c.category_id for update
  ) locked;

  if exists (
    select 1 from ymoney.tb_mon_category c
    where c.parent_category_id = any(target_ids) and not (c.category_id = any(target_ids))
  ) then raise exception '하위 카테고리 관계를 확인해주세요.'; end if;

  other_id := ymoney.fn_mon_ensure_other_category(p_ledger_id);
  -- 날짜·금액·메모·삭제 상태는 유지합니다. 이미 숨긴 원장도 FK 때문에 함께 옮깁니다.
  update ymoney.tb_mon_transaction set category_id = other_id
  where ledger_id = p_ledger_id and trans_type = 'EXPENSE' and category_id = any(target_ids);
  get diagnostics moved_count = row_count;

  -- FK 제약으로 예상 밖 원장 참조가 남아 있다면 전체 작업을 롤백합니다.
  delete from ymoney.tb_mon_category where category_id = any(target_ids);
  return moved_count;
end;
$$;
revoke all on function ymoney.fn_mon_remove_expense_category(bigint, bigint) from public, anon, authenticated;

-- 기존 카테고리 관리와 동일하게 활성 프로필을 가진 가계부 멤버만 호출할 수 있습니다.
create function ymoney.fn_mon_delete_expense_category(p_ledger_id bigint, p_category_id bigint)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from ymoney.tb_mon_ledger_member lm
    join public.tb_user u on u.user_srno = lm.user_srno
    where lm.ledger_id = p_ledger_id and u.user_uuid = auth.uid() and u.use_yn = 'Y'
  ) then
    raise exception '이 가계부의 카테고리를 삭제할 권한이 없습니다.' using errcode = '42501';
  end if;
  return ymoney.fn_mon_remove_expense_category(p_ledger_id, p_category_id);
end;
$$;
revoke all on function ymoney.fn_mon_delete_expense_category(bigint, bigint) from public, anon, authenticated;
grant execute on function ymoney.fn_mon_delete_expense_category(bigint, bigint) to authenticated;

commit;
