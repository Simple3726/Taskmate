export interface DictionarySuggestionCandidate {
  term: string
  meaning: string
}

const HONORIFIC_SET = new Set([
  'anh',
  'chị',
  'em',
  'bạn',
  'thầy',
  'cô',
  'sếp',
  'bác',
  'chú',
  'ông',
  'bà',
  'team',
  'nhóm',
  'phòng'
])

/**
 * FR-14: Detects abbreviation/proper-noun expansion when the user edits an AI-generated task title.
 * Example:
 *   before: "Gửi báo giá cho anh M"
 *   after:  "Gửi báo giá cho anh Minh, khách hàng ABC"
 *   -> { term: "anh M", meaning: "anh Minh, khách hàng ABC" }
 */
export function detectDictionaryReplacementCandidate(
  beforeTitle: string,
  afterTitle: string
): DictionarySuggestionCandidate | null {
  const beforeClean = beforeTitle.trim().replace(/\s+/g, ' ')
  const afterClean = afterTitle.trim().replace(/\s+/g, ' ')
  if (!beforeClean || !afterClean || beforeClean === afterClean) return null

  const beforeTokens = beforeClean.split(' ')
  const afterTokens = afterClean.split(' ')

  let prefixLen = 0
  while (
    prefixLen < beforeTokens.length &&
    prefixLen < afterTokens.length &&
    beforeTokens[prefixLen]!.toLocaleLowerCase('vi-VN') ===
      afterTokens[prefixLen]!.toLocaleLowerCase('vi-VN')
  ) {
    prefixLen++
  }

  let beforeEnd = beforeTokens.length - 1
  let afterEnd = afterTokens.length - 1
  while (
    beforeEnd >= prefixLen &&
    afterEnd >= prefixLen &&
    beforeTokens[beforeEnd]!.toLocaleLowerCase('vi-VN') ===
      afterTokens[afterEnd]!.toLocaleLowerCase('vi-VN')
  ) {
    beforeEnd--
    afterEnd--
  }

  if (beforeEnd < prefixLen || afterEnd < prefixLen) {
    return null
  }

  // Include immediately preceding honorific (e.g. "anh" before "M") so "anh M" -> "anh Minh"
  if (
    prefixLen > 0 &&
    HONORIFIC_SET.has(beforeTokens[prefixLen - 1]!.toLocaleLowerCase('vi-VN'))
  ) {
    prefixLen--
  }

  const oldSliceTokens = beforeTokens.slice(prefixLen, beforeEnd + 1)
  const newSliceTokens = afterTokens.slice(prefixLen, afterEnd + 1)

  if (oldSliceTokens.length === 0 || oldSliceTokens.length > 3) return null
  if (newSliceTokens.length === 0 || newSliceTokens.length > 10) return null

  const term = oldSliceTokens.join(' ').replace(/^[,.:;-]+|[,.:;-]+$/g, '').trim()
  const meaning = newSliceTokens.join(' ').replace(/^[,.:;-]+|[,.:;-]+$/g, '').trim()

  if (!term || !meaning) return null
  if (term.length > 24 || meaning.length < 2 || meaning.length > 100) return null
  if (term.toLocaleLowerCase('vi-VN') === meaning.toLocaleLowerCase('vi-VN')) return null

  // Prefer suggesting when the original token looks like an abbreviation, initial, acronym, or short alias
  const looksLikeAbbreviationOrAlias =
    meaning.length > term.length || /^[A-ZĐ0-9]{1,6}$/u.test(oldSliceTokens[oldSliceTokens.length - 1]!)
  if (!looksLikeAbbreviationOrAlias) return null

  return { term, meaning }
}
