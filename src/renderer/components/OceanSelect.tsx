import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '@renderer/lib/utils'

export interface OceanSelectOption {
  value: string
  label: string
  dotColor?: string
}

interface OceanSelectProps {
  value: string
  onValueChange: (value: string) => void
  options: OceanSelectOption[]
  placeholder?: string
  ariaLabel?: string
  variant?: 'control' | 'pill'
  disabled?: boolean
  className?: string
}

/**
 * Unified Ocean Glass Select built on @radix-ui/react-select to replace raw OS <select> menus.
 */
export function OceanSelect({
  value,
  onValueChange,
  options,
  placeholder = 'Chọn...',
  ariaLabel,
  variant = 'control',
  disabled = false,
  className
}: OceanSelectProps) {
  const selectedOption = options.find((opt) => opt.value === value)

  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          'inline-flex items-center justify-between gap-2 border border-slate-300/85 bg-white/95 text-ink-primary shadow-sm outline-none transition hover:border-slate-400/80 hover:bg-white focus:border-ocean-primary focus:ring-2 focus:ring-ocean-tint disabled:cursor-not-allowed disabled:opacity-55',
          variant === 'pill'
            ? 'rounded-pill px-3 py-1 text-[11.5px] font-medium'
            : 'w-full rounded-control px-2.5 py-1.5 text-[12.5px] font-medium',
          className
        )}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {selectedOption?.dotColor ? (
            <span
              style={{ backgroundColor: selectedOption.dotColor }}
              className="h-2 w-2 shrink-0 rounded-full"
            />
          ) : null}
          <SelectPrimitive.Value placeholder={placeholder}>
            {selectedOption ? selectedOption.label : placeholder}
          </SelectPrimitive.Value>
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-secondary" strokeWidth={1.85} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={5}
          className="z-50 max-h-64 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-[12px] border border-slate-300/85 bg-white/96 p-1 text-ink-primary shadow-[0_12px_32px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] backdrop-blur-xl data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95"
        >
          <SelectPrimitive.Viewport className="space-y-0.5">
            {options.map((opt) => (
              <SelectPrimitive.Item
                key={opt.value}
                value={opt.value}
                className="relative flex cursor-pointer select-none items-center justify-between gap-3 rounded-[8px] px-2.5 py-1.5 text-[12.5px] font-medium text-ink-primary outline-none transition-colors data-[highlighted]:bg-ocean-tint data-[highlighted]:text-ocean-primary data-[state=checked]:font-semibold data-[state=checked]:text-ocean-primary"
              >
                <span className="flex min-w-0 items-center gap-2 truncate">
                  {opt.dotColor ? (
                    <span
                      style={{ backgroundColor: opt.dotColor }}
                      className="h-2 w-2 shrink-0 rounded-full"
                    />
                  ) : null}
                  <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                </span>
                <SelectPrimitive.ItemIndicator className="shrink-0 text-ocean-primary">
                  <Check className="h-3.5 w-3.5" strokeWidth={2.25} />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
