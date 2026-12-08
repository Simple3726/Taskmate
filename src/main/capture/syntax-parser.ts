import type { WorkspaceDTO } from '@shared/ipc-schemas'

export interface ParsedCaptureSyntax {
  isForceRaw: boolean
  matchedWorkspace: WorkspaceDTO | null
  cleanedText: string
}

function normalizeVi(text: string): string {
  return text.normalize('NFC').toLocaleLowerCase('vi-VN')
}

function stripLeadingRawPrefix(input: string): { stripped: string; hadRawPrefix: boolean } {
  const trimmedStart = input.trimStart()

  // Match "/raw" followed by whitespace or end of string (case-insensitive)
  if (/^\/raw(?=\s|$)/i.test(trimmedStart)) {
    return {
      stripped: trimmedStart.replace(/^\/raw\s*/i, ''),
      hadRawPrefix: true
    }
  }

  // Match "!" prefix at start of capture
  if (trimmedStart.startsWith('!')) {
    return {
      stripped: trimmedStart.slice(1).trimStart(),
      hadRawPrefix: true
    }
  }

  return {
    stripped: trimmedStart,
    hadRawPrefix: false
  }
}

/**
 * Parses Quick-capture inline keyboard syntax:
 * - Leading `/raw` or `!` forces local manual task creation (zero AI transmission).
 * - `@tên_workspace` (or `@[Tên Workspace]`) resolves against active workspaces
 *   using longest-name-first Vietnamese Unicode matching and strips the tag from the text.
 * Supports combinations in either order:
 * - `/raw @Cá nhân Mua cáp HDMI`
 * - `@Đồ án SWE ! Sửa lỗi đăng nhập`
 */
export function parseCaptureSyntax(
  rawInput: string,
  workspaces: WorkspaceDTO[]
): ParsedCaptureSyntax {
  let working = rawInput.trim()
  let isForceRaw = false
  let matchedWorkspace: WorkspaceDTO | null = null

  // Pass 1: check leading /raw or !
  const firstRawCheck = stripLeadingRawPrefix(working)
  if (firstRawCheck.hadRawPrefix) {
    isForceRaw = true
    working = firstRawCheck.stripped
  }

  // Sort active workspaces longest-name-first so "@Đồ án SWE" wins over "@Đồ án"
  const sortedWorkspaces = [...workspaces].sort((a, b) => b.name.length - a.name.length)

  // Check for @[Workspace Name] or @Workspace Name anywhere at start or inline
  // 1) Leading @WorkspaceName or inline @WorkspaceName followed by boundary
  const atIndex = working.indexOf('@')
  if (atIndex !== -1) {
    const beforeAt = working.slice(0, atIndex)
    const afterAt = working.slice(atIndex + 1)

    // Bracketed syntax: @[Tên Workspace]
    const bracketMatch = afterAt.match(/^\[([^\]]+)\]\s*/)
    if (bracketMatch && bracketMatch[1]) {
      const targetNorm = normalizeVi(bracketMatch[1].trim())
      const found = sortedWorkspaces.find((ws) => normalizeVi(ws.name) === targetNorm)
      if (found) {
        matchedWorkspace = found
        working = `${beforeAt}${afterAt.slice(bracketMatch[0].length)}`.trim()
      }
    }

    // Direct @tên_workspace match (supports spaces & Vietnamese diacritics)
    if (!matchedWorkspace) {
      const afterAtNorm = normalizeVi(afterAt)
      for (const ws of sortedWorkspaces) {
        const wsNorm = normalizeVi(ws.name)
        if (!wsNorm) continue

        if (afterAtNorm.startsWith(wsNorm)) {
          const nextChar = afterAt.slice(ws.name.normalize('NFC').length)[0]
          const isBoundary =
            nextChar === undefined || /\s|[,.;:!?-]/.test(nextChar)
          if (isBoundary) {
            matchedWorkspace = ws
            const restAfterWs = afterAt.slice(ws.name.normalize('NFC').length).replace(/^[\s:,-]+/, '')
            working = `${beforeAt}${restAfterWs}`.trim()
            break
          }
        }

        // Also support underscore alias e.g. @Đồ_án_SWE or @Cá_nhân
        const wsUnderscoreNorm = wsNorm.replace(/\s+/g, '_')
        if (afterAtNorm.startsWith(wsUnderscoreNorm)) {
          const nextChar = afterAt.slice(wsUnderscoreNorm.length)[0]
          const isBoundary =
            nextChar === undefined || /\s|[,.;:!?-]/.test(nextChar)
          if (isBoundary) {
            matchedWorkspace = ws
            const restAfterWs = afterAt.slice(wsUnderscoreNorm.length).replace(/^[\s:,-]+/, '')
            working = `${beforeAt}${restAfterWs}`.trim()
            break
          }
        }
      }
    }
  }

  // Pass 2: check leading /raw or ! again in case user wrote "@Cá nhân /raw Mua sữa"
  if (!isForceRaw) {
    const secondRawCheck = stripLeadingRawPrefix(working)
    if (secondRawCheck.hadRawPrefix) {
      isForceRaw = true
      working = secondRawCheck.stripped
    }
  }

  return {
    isForceRaw,
    matchedWorkspace,
    cleanedText: working.trim()
  }
}
