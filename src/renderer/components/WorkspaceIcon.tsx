import {
  BookOpen,
  Briefcase,
  Code2,
  Folder,
  GraduationCap,
  Heart,
  Rocket,
  Shield,
  Sparkles,
  User,
  type LucideProps
} from 'lucide-react'

const ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  user: User,
  briefcase: Briefcase,
  'graduation-cap': GraduationCap,
  'code-2': Code2,
  sparkles: Sparkles,
  'book-open': BookOpen,
  rocket: Rocket,
  heart: Heart,
  shield: Shield,
  folder: Folder
}

interface WorkspaceIconProps extends LucideProps {
  iconName: string
}

export function WorkspaceIcon({ iconName, strokeWidth = 1.75, ...rest }: WorkspaceIconProps) {
  const IconComponent = ICON_MAP[iconName] ?? Folder
  return <IconComponent strokeWidth={strokeWidth} {...rest} />
}
