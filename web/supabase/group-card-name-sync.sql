begin;
set local lock_timeout = '5s';

create or replace function ymoney.fn_mon_link_own_card_to_group(
  p_group_ledger_id bigint, p_personal_payment_method_id bigint, p_group_method_name text
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  caller_srno text;
  personal_card ymoney.tb_mon_payment_method%rowtype;
  group_method_id bigint;
  group_name text;
begin
  if ymoney.fn_mon_group_card_member(p_group_ledger_id) is null then
    raise exception '공유 가계부에 접근할 권한이 없습니다.' using errcode = '42501';
  end if;
  -- 같은 그룹의 등록을 직렬화하고 잠금을 기다린 경우 멤버십을 다시 확인합니다.
  perform 1 from ymoney.tb_mon_ledger where ledger_id = p_group_ledger_id for no key update;
  caller_srno := ymoney.fn_mon_group_card_member(p_group_ledger_id);
  if caller_srno is null then
    raise exception '공유 가계부에 접근할 권한이 없습니다.' using errcode = '42501';
  end if;

  select p.* into personal_card
  from ymoney.tb_mon_payment_method p
  join ymoney.tb_mon_ledger l on l.ledger_id = p.ledger_id
  join ymoney.tb_mon_ledger_member m on m.ledger_id = l.ledger_id and m.user_srno = caller_srno
  where p.payment_method_id = p_personal_payment_method_id
    and l.ledger_type = 'PERSONAL' and l.created_by_user_srno = caller_srno
    and p.method_type = 'CARD' and p.is_active and p.method_name <> '기타 카드'
  for share of p;
  if not found then
    raise exception '연결할 개인 카드를 확인할 수 없습니다.' using errcode = '42501';
  end if;

  select link.group_payment_method_id into group_method_id
  from ymoney.tb_mon_group_card_link link
  where link.personal_payment_method_id = personal_card.payment_method_id
    and link.group_ledger_id = p_group_ledger_id;
  if found then return group_method_id; end if;

  -- 이전 클라이언트와의 호출 호환을 위해 기존 인자는 유지합니다.
  group_name := personal_card.method_name;
  if group_name is null or char_length(group_name) not between 1 and 30 or group_name = '기타 카드' then
    raise exception '공유 가계부 카드 이름을 확인해주세요.' using errcode = '22023';
  end if;
  if exists (select 1 from ymoney.tb_mon_payment_method p
    where p.ledger_id = p_group_ledger_id and p.method_type = 'CARD' and p.is_active
      and btrim(p.method_name) = group_name)
  then raise exception '공유 가계부에 같은 이름의 카드가 있습니다.' using errcode = '23505'; end if;

  insert into ymoney.tb_mon_payment_method (ledger_id, method_type, method_name, icon_key, issuer_code, sort_order)
  values (p_group_ledger_id, 'CARD', group_name, personal_card.icon_key, personal_card.issuer_code,
    (select coalesce(max(p.sort_order), -1) + 1 from ymoney.tb_mon_payment_method p
     where p.ledger_id = p_group_ledger_id and p.method_type = 'CARD'))
  returning payment_method_id into group_method_id;

  insert into ymoney.tb_mon_group_card_link (group_payment_method_id, personal_payment_method_id, group_ledger_id)
  values (group_method_id, personal_card.payment_method_id, p_group_ledger_id);
  return group_method_id;
end;
$$;
revoke all on function ymoney.fn_mon_link_own_card_to_group(bigint, bigint, text) from public, anon, authenticated;
grant execute on function ymoney.fn_mon_link_own_card_to_group(bigint, bigint, text) to authenticated;

-- 연결된 카드만 개인 카드 이름을 따릅니다. 양쪽 결제수단 ID는 그대로 유지합니다.
create or replace function ymoney.fn_mon_sync_group_card_name()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.method_type <> 'CARD' then
    return new;
  end if;

  if exists (
    select 1
    from ymoney.tb_mon_group_card_link link
    join ymoney.tb_mon_payment_method personal
      on personal.payment_method_id = link.personal_payment_method_id
    where link.group_payment_method_id = new.payment_method_id
      and personal.method_name is distinct from new.method_name
  ) then
    raise exception 'linked_card_name_inherited' using errcode = '22023';
  end if;

  update ymoney.tb_mon_payment_method shared
  set method_name = new.method_name, updated_at = now()
  from ymoney.tb_mon_group_card_link link
  where link.personal_payment_method_id = new.payment_method_id
    and link.group_payment_method_id = shared.payment_method_id
    and shared.method_name is distinct from new.method_name;
  return new;
end;
$$;

revoke all on function ymoney.fn_mon_sync_group_card_name() from public, anon, authenticated;

create trigger sync_mon_group_card_name
  after update of method_name on ymoney.tb_mon_payment_method
  for each row when (old.method_name is distinct from new.method_name)
  execute function ymoney.fn_mon_sync_group_card_name();

-- 이전에 공유용 별칭을 저장한 카드에도 개인 카드 이름을 반영합니다.
update ymoney.tb_mon_payment_method shared
set method_name = personal.method_name, updated_at = now()
from ymoney.tb_mon_group_card_link link
join ymoney.tb_mon_payment_method personal
  on personal.payment_method_id = link.personal_payment_method_id
where shared.payment_method_id = link.group_payment_method_id
  and shared.method_name is distinct from personal.method_name;

commit;
