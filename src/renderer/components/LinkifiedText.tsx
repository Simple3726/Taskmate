import { ExternalLink } from 'lucide-react'
import { parseSafeLinkSegments } from '@shared/url-linkify'

interface LinkifiedTextProps {
  text: string
  className?: string
}

export function LinkifiedText({ text, className }: LinkifiedTextProps) {
  const segments = parseSafeLinkSegments(text)

  if (segments.length === 0) {
    return null
  }

  return (
    <span className={className}>
      {segments.map((segment, index) => {
        if (segment.type === 'link' && segment.href) {
          const href = segment.href
          return (
            <a
              key={`${href}-${index}`}
              href={href}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                void window.taskmate?.openExternalUrl(href)
              }}
              title={`Mở liên kết an toàn: ${href}`}
              className="inline-flex items-center gap-1 break-all font-medium text-ocean-primary underline decoration-ocean-primary/40 underline-offset-2 transition-colors hover:text-ocean-hover hover:decoration-ocean-hover"
            >
              <span>{segment.value}</span>
              <ExternalLink className="inline h-3 w-3 shrink-0" strokeWidth={1.75} />
            </a>
          )
        }

        return <span key={index}>{segment.value}</span>
      })}
    </span>
  )
}
