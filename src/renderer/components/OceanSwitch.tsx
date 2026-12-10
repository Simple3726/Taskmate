import * as Switch from '@radix-ui/react-switch'

interface OceanSwitchProps {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  disabled?: boolean
  ariaLabel?: string
}

export function OceanSwitch({
  checked,
  onCheckedChange,
  disabled = false,
  ariaLabel
}: OceanSwitchProps) {
  return (
    <Switch.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className="peer inline-flex h-[22px] w-[40px] shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-slate-300/95 p-[2px] shadow-inner transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ocean-primary/40 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-ocean-primary"
    >
      <Switch.Thumb className="pointer-events-none block h-[18px] w-[18px] rounded-full bg-white shadow-sm ring-0 transition-transform duration-150 data-[state=checked]:translate-x-[18px] data-[state=unchecked]:translate-x-0" />
    </Switch.Root>
  )
}
