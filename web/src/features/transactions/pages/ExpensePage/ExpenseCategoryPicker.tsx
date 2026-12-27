import { useLayoutEffect, useRef, useState } from 'react'
import type { CategoryGroup } from '../../../categories/categories.utils'
import type { ExpenseCategory } from '../../expense-options.api'

type Props = {
  categories: ExpenseCategory[]
  groups: CategoryGroup[]
  active_id: string | null
  on_choose: (id: string, from_all: boolean) => void
}

const quick_limit = 8

/** 같은 시트 안에서 두 줄의 빠른 선택과 그룹별 전체 선택을 제공합니다. */
export default function ExpenseCategoryPicker({ categories, groups, active_id, on_choose }: Props) {
  const [is_open, set_is_open] = useState(false)
  const trigger_ref = useRef<HTMLButtonElement>(null)
  const back_ref = useRef<HTMLButtonElement>(null)
  const restore_focus = useRef(false)
  const has_more = categories.length >= quick_limit
  const quick_categories = categories.slice(0, has_more ? quick_limit - 1 : quick_limit)
  const active_category = categories.find(category => category.category_id === active_id)

  // 전체 보기에서 고른 항목도 입력 화면에서 선택 표시를 확인할 수 있습니다.
  if (has_more && active_category && !quick_categories.includes(active_category)) {
    quick_categories[quick_categories.length - 1] = active_category
  }

  useLayoutEffect(() => {
    if (is_open) back_ref.current?.focus()
    else if (restore_focus.current) {
      restore_focus.current = false
      trigger_ref.current?.focus()
    }
  }, [is_open])

  function close_all() {
    restore_focus.current = true
    set_is_open(false)
  }

  function render_chip(category: ExpenseCategory, from_all: boolean) {
    const selected = category.category_id === active_id
    return <button
      key={category.category_id}
      type="button"
      className={selected ? 'expense-chip is-selected' : 'expense-chip'}
      aria-pressed={selected}
      title={category.category_name}
      onClick={() => {
        if (from_all) close_all()
        on_choose(category.category_id, from_all)
      }}
    >
      {category.icon_key && <span aria-hidden="true">{category.icon_key} </span>}
      {category.category_name}
    </button>
  }

  const grouped = new Map<string | null, ExpenseCategory[]>()
  const active_group_ids = new Set(groups.map(group => group.category_group_id))
  for (const category of categories) {
    const group_id = category.category_group_id
    const key = group_id && active_group_ids.has(group_id) ? group_id : null
    const group = grouped.get(key)
    if (group) group.push(category)
    else grouped.set(key, [category])
  }
  const sections = [...groups.map(group => ({
    id: group.category_group_id,
    name: group.group_name,
    categories: grouped.get(group.category_group_id),
  })), {
    id: 'ungrouped',
    name: '그룹 미지정',
    categories: grouped.get(null),
  }]

  return <>
    <div className="expense-category-quick" role="group" aria-label="카테고리 선택">
      {quick_categories.map(category => render_chip(category, false))}
      {has_more && <button ref={trigger_ref} type="button" className="expense-chip expense-category-more"
        aria-haspopup="dialog" onClick={() => set_is_open(true)}>전체 보기 ›</button>}
    </div>
    {is_open && <dialog className="expense-category-dialog" ref={node => {
      if (node && !node.open) node.showModal()
    }} aria-labelledby="expense-category-dialog-title" onCancel={event => {
      event.preventDefault()
      event.stopPropagation()
      close_all()
    }} onClick={event => {
      if (event.target === event.currentTarget) close_all()
    }}>
      <div className="expense-category-panel">
        <header className="expense-topbar">
          <button ref={back_ref} type="button" onClick={close_all}>‹ 돌아가기</button>
          <strong id="expense-category-dialog-title">전체 카테고리</strong>
          <span />
        </header>
        <div className="expense-category-groups">
          {sections.map(section => section.categories?.length ? <section key={section.id}>
            <h3>{section.name}</h3>
            <div className="expense-category-group-chips">
              {section.categories.map(category => render_chip(category, true))}
            </div>
          </section> : null)}
        </div>
      </div>
    </dialog>}
  </>
}
