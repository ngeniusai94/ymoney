begin;
set local lock_timeout = '5s';

-- 출처 연결은 비공개입니다. 그룹 결제수단에는 이름·유형·아이콘·코드만 복사합니다.
create table ymoney.tb_mon_group_card_link (
  group_payment_method_id bigint primary key
    references ymoney.tb_mon_payment_method(payment_method_id) on delete cascade,
  personal_payment_method_id bigint not null
    references ymoney.tb_mon_payment_method(payment_method_id) on delete cascade,
  group_ledger_id bigint not null
    references ymoney.tb_mon_ledger(ledger_id) on delete cascade,
  unique (personal_payment_method_id, group_ledger_id)
);
create index mon_group_card_link_group_ledger_idx on ymoney.tb_mon_group_card_link(group_ledger_id);
alter table ymoney.tb_mon_group_card_link enable row level security;
revoke all on table ymoney.tb_mon_group_card_link from public, anon, authenticated;

-- 세션의 활성 회원이며 대상 그룹에 참여 중인 경우에만 사용자 번호를 돌려줍니다.
create function ymoney.fn_mon_group_card_member(p_group_ledger_id bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select u.user_srno
  from public.tb_user u
  join ymoney.tb_mon_ledger_member m on m.user_srno = u.user_srno
  join ymoney.tb_mon_ledger l on l.ledger_id = m.ledger_id
  where u.user_uuid = auth.uid() and u.use_yn = 'Y'
    and l.ledger_id = p_group_ledger_id and l.ledger_type = 'GROUP'
$$;
revoke all on function ymoney.fn_mon_group_card_member(bigint) from public, anon, authenticated;

create function ymoney.fn_mon_list_own_cards_for_group(p_group_ledger_id bigint)
returns table (payment_method_id bigint, method_name text, icon_key text, already_linked boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  caller_srno text := ymoney.fn_mon_group_card_member(p_group_ledger_id);
begin
  if caller_srno is null then
    raise exception '공유 가계부에 접근할 권한이 없습니다.' using errcode = '42501';
  end if;

  return query
  select p.payment_method_id, p.method_name::text, p.icon_key::text,
    exists (select 1 from ymoney.tb_mon_group_card_link link
      where link.personal_payment_method_id = p.payment_method_id and link.group_ledger_id = p_group_ledger_id)
  from ymoney.tb_mon_payment_method p
  join ymoney.tb_mon_ledger l on l.ledger_id = p.ledger_id
  join ymoney.tb_mon_ledger_member m on m.ledger_id = l.ledger_id and m.user_srno = caller_srno
  where l.ledger_type = 'PERSONAL' and l.created_by_user_srno = caller_srno
    and p.method_type = 'CARD' and p.is_active and p.method_name <> '기타 카드'
  order by p.sort_order, p.payment_method_id;
end;
$$;
revoke all on function ymoney.fn_mon_list_own_cards_for_group(bigint) from public, anon, authenticated;
grant execute on function ymoney.fn_mon_list_own_cards_for_group(bigint) to authenticated;

create function ymoney.fn_mon_link_own_card_to_group(
  p_group_ledger_id bigint, p_personal_payment_method_id bigint, p_group_method_name text
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  caller_srno text;
  personal_card ymoney.tb_mon_payment_method%rowtype;
  group_method_id bigint;
  group_name text := btrim(p_group_method_name);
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

-- 카드가 현금으로 바뀌었을 때도 카드 간 연결만 해제하고 원장은 그대로 둡니다.
create function ymoney.fn_mon_unlink_noncard_payment_method()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from ymoney.tb_mon_group_card_link
  where group_payment_method_id = new.payment_method_id or personal_payment_method_id = new.payment_method_id;
  return new;
end;
$$;
revoke all on function ymoney.fn_mon_unlink_noncard_payment_method() from public, anon, authenticated;
create trigger unlink_mon_noncard_payment_method
  after update of method_type on ymoney.tb_mon_payment_method
  for each row when (old.method_type = 'CARD' and new.method_type <> 'CARD')
  execute function ymoney.fn_mon_unlink_noncard_payment_method();

commit;
