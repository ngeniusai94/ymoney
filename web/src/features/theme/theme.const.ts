/** 테마 변경 화면의 표시 순서입니다. 버터가 새 기기의 기본 테마입니다. */
export const themes = [
  { id: 'butter', name: '버터', colors: ['#fffaf1', '#f8e7b7', '#886b52'] },
  { id: 'mint', name: '민트', colors: ['#f2fbf7', '#d7f0e5', '#4f8f78'] },
  { id: 'lavender', name: '라벤더', colors: ['#f8f5ff', '#e8e1fa', '#7567a8'] },
  { id: 'peach', name: '피치', colors: ['#fff7f1', '#f7dfd1', '#a96545'] },
  { id: 'sky', name: '스카이', colors: ['#f2f8fd', '#d9eaf7', '#507fa5'] },
] as const
export type ThemeId = typeof themes[number]['id']
export const theme_storage_key = 'household-ledger-toktok-theme'

/** 저장값이 없거나 알 수 없는 경우 기본 버터 테마를 사용합니다. */
export function resolve_theme_id(value: string | null): ThemeId {
  const theme = themes.find((item) => item.id === value)
  return theme?.id ?? 'butter'
}
