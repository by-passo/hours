// Import the individual artwork, not a font containing every Phosphor icon.
// Named exports let Vite leave workspace-only icons out of the popup.
export { default as ArrowLeft } from "@phosphor-icons/core/duotone/arrow-left-duotone.svg?inline";
export { default as ArrowRight } from "@phosphor-icons/core/duotone/arrow-right-duotone.svg?inline";
export { default as ArrowSquareOut } from "@phosphor-icons/core/duotone/arrow-square-out-duotone.svg?inline";
export { default as ArrowUpRight } from "@phosphor-icons/core/duotone/arrow-up-right-duotone.svg?inline";
export { default as CalendarDots } from "@phosphor-icons/core/duotone/calendar-dots-duotone.svg?inline";
export { default as CaretDown } from "@phosphor-icons/core/duotone/caret-down-duotone.svg?inline";
export { default as CaretLeft } from "@phosphor-icons/core/duotone/caret-left-duotone.svg?inline";
export { default as CaretRight } from "@phosphor-icons/core/duotone/caret-right-duotone.svg?inline";
export { default as CaretUp } from "@phosphor-icons/core/duotone/caret-up-duotone.svg?inline";
export { default as ChartBar } from "@phosphor-icons/core/duotone/chart-bar-duotone.svg?inline";
export { default as Check } from "@phosphor-icons/core/regular/check.svg?inline";
export { default as Clock } from "@phosphor-icons/core/duotone/clock-duotone.svg?inline";
export { default as Cloud } from "@phosphor-icons/core/duotone/cloud-duotone.svg?inline";
export { default as CloudArrowUp } from "@phosphor-icons/core/duotone/cloud-arrow-up-duotone.svg?inline";
export { default as CloudCheck } from "@phosphor-icons/core/duotone/cloud-check-duotone.svg?inline";
export { default as CloudWarning } from "@phosphor-icons/core/duotone/cloud-warning-duotone.svg?inline";
export { default as ClipboardText } from "@phosphor-icons/core/duotone/clipboard-text-duotone.svg?inline";
export { default as Copy } from "@phosphor-icons/core/duotone/copy-duotone.svg?inline";
export { default as CurrencyDollar } from "@phosphor-icons/core/duotone/currency-dollar-duotone.svg?inline";
export { default as DotsSixVertical } from "@phosphor-icons/core/duotone/dots-six-vertical-duotone.svg?inline";
export { default as Eye } from "@phosphor-icons/core/duotone/eye-duotone.svg?inline";
export { default as FileArrowUp } from "@phosphor-icons/core/duotone/file-arrow-up-duotone.svg?inline";
export { default as FileText } from "@phosphor-icons/core/duotone/file-text-duotone.svg?inline";
export { default as Folder } from "@phosphor-icons/core/duotone/folder-duotone.svg?inline";
export { default as FolderPlus } from "@phosphor-icons/core/duotone/folder-plus-duotone.svg?inline";
export { default as Gear } from "@phosphor-icons/core/duotone/gear-duotone.svg?inline";
export { default as Globe } from "@phosphor-icons/core/duotone/globe-hemisphere-west-duotone.svg?inline";
export { default as Intersect } from "@phosphor-icons/core/duotone/intersect-duotone.svg?inline";
export { default as Key } from "@phosphor-icons/core/duotone/key-duotone.svg?inline";
export { default as Lock } from "@phosphor-icons/core/duotone/lock-duotone.svg?inline";
export { default as Monitor } from "@phosphor-icons/core/duotone/monitor-duotone.svg?inline";
export { default as MoonStars } from "@phosphor-icons/core/duotone/moon-stars-duotone.svg?inline";
export { default as Pencil } from "@phosphor-icons/core/duotone/pencil-simple-duotone.svg?inline";
export { default as Play } from "@phosphor-icons/core/duotone/play-duotone.svg?inline";
export { default as Plug } from "@phosphor-icons/core/duotone/plug-duotone.svg?inline";
export { default as Plus } from "@phosphor-icons/core/regular/plus.svg?inline";
export { default as PuzzlePiece } from "@phosphor-icons/core/duotone/puzzle-piece-duotone.svg?inline";
export { default as Receipt } from "@phosphor-icons/core/duotone/receipt-duotone.svg?inline";
export { default as ShieldWarning } from "@phosphor-icons/core/duotone/shield-warning-duotone.svg?inline";
export { default as Sidebar } from "@phosphor-icons/core/duotone/sidebar-duotone.svg?inline";
export { default as SignOut } from "@phosphor-icons/core/duotone/sign-out-duotone.svg?inline";
export { default as Stop } from "@phosphor-icons/core/duotone/stop-duotone.svg?inline";
export { default as Sun } from "@phosphor-icons/core/duotone/sun-duotone.svg?inline";
export { default as TimerIcon } from "@phosphor-icons/core/duotone/timer-duotone.svg?inline";
export { default as Trash } from "@phosphor-icons/core/duotone/trash-duotone.svg?inline";
export { default as Unite } from "@phosphor-icons/core/duotone/unite-duotone.svg?inline";
export { default as Users } from "@phosphor-icons/core/duotone/users-duotone.svg?inline";
export { default as User } from "@phosphor-icons/core/duotone/user-duotone.svg?inline";
export { default as Briefcase } from "@phosphor-icons/core/duotone/briefcase-duotone.svg?inline";
export { default as Search } from "@phosphor-icons/core/duotone/magnifying-glass-duotone.svg?inline";
export { default as X } from "@phosphor-icons/core/regular/x.svg?inline";

// Alpha masks retain Phosphor's two tones and follow the text color, without
// parsing SVG markup from strings or requiring a network request per icon.
export function Icon({ icon, size = 16 }: { icon: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      class="ph"
      style={{ width: `${size}px`, height: `${size}px`, maskImage: `url("${icon}")` }}
    />
  );
}
