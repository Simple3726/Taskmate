export interface LinkSegment {
  type: 'text' | 'link'
  value: string
  href?: string
}

const HTTP_URL_REGEX = /https?:\/\/[^\s<>"]+/gi
const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', ']', '}'])

function trimUnbalancedTrailingChars(rawUrl: string): { cleanUrl: string; trailing: string } {
  let end = rawUrl.length

  while (end > 0) {
    const ch = rawUrl[end - 1]
    if (!ch) break

    if (TRAILING_PUNCTUATION.has(ch)) {
      end--
      continue
    }

    if (ch === ')') {
      const candidate = rawUrl.slice(0, end)
      let openCount = 0
      let closeCount = 0
      for (const c of candidate) {
        if (c === '(') openCount++
        else if (c === ')') closeCount++
      }
      if (closeCount > openCount) {
        end--
        continue
      }
    }

    break
  }

  return {
    cleanUrl: rawUrl.slice(0, end),
    trailing: rawUrl.slice(end)
  }
}

export function isSafeHttpUrl(candidate: string): boolean {
  try {
    const parsed = new URL(candidate)
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.trim().length > 0
    )
  } catch {
    return false
  }
}

/**
 * Splits free-form text into text and safe http(s):// link segments.
 * Never linkifies javascript:, file:, data:, or custom OS schemes.
 */
export function parseSafeLinkSegments(text: string): LinkSegment[] {
  if (!text) return []

  const segments: LinkSegment[] = []
  let cursor = 0

  for (const match of text.matchAll(HTTP_URL_REGEX)) {
    const matchIndex = match.index ?? 0
    const rawMatch = match[0]

    if (matchIndex > cursor) {
      segments.push({
        type: 'text',
        value: text.slice(cursor, matchIndex)
      })
    }

    const { cleanUrl, trailing } = trimUnbalancedTrailingChars(rawMatch)

    if (isSafeHttpUrl(cleanUrl)) {
      segments.push({
        type: 'link',
        value: cleanUrl,
        href: cleanUrl
      })
      if (trailing.length > 0) {
        segments.push({
          type: 'text',
          value: trailing
        })
      }
    } else {
      segments.push({
        type: 'text',
        value: rawMatch
      })
    }

    cursor = matchIndex + rawMatch.length
  }

  if (cursor < text.length) {
    segments.push({
      type: 'text',
      value: text.slice(cursor)
    })
  }

  return segments
}

export function extractSafeUrls(text: string): string[] {
  return parseSafeLinkSegments(text)
    .filter((seg): seg is LinkSegment & { href: string } => seg.type === 'link' && Boolean(seg.href))
    .map((seg) => seg.href)
}
