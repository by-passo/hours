# Passo Hours · Motion

**Soften hover, never delay a result.** [Shared CSS](../packages/ui/motion.css) eases button fills in workspace navigation, view switches, sessions and the side panel. [Segmented and underline controls](../packages/ui/primitives.tsx) change unselected label color instead. Composer and search fields change border color. Primary actions ease their existing brightness change.

## First visit

Use [directional transitions](../apps/web/src/setup-motion.ts) for explicit Next and Back actions in onboarding and Clockify. Crossfade the outgoing content over 165 ms and ease in the next step over 340 ms, with a 34 px slide that reverses on Back. The card and footer settle over 390 ms. Keep only the current step interactive and focus its heading. Do not wait for a network request inside a view transition. Browsers without view transitions change steps immediately.

The short client and rate follow-ups expand in place over 300 ms; disable and remove them from keyboard navigation immediately on collapse. Keep draft values and focus intact during typing, refreshes and Back. Reduced motion and forced colors skip movement. The larger motion budget here is for changes of step, not hover, tracking updates or amounts.

## Import guides

The [API key guide](../apps/web/src/import-guides.tsx) uses a native modal dialog. Fade the dialog and backdrop over 150 ms and settle the dialog over 190 ms. Closing returns focus to the guide. In the [import tree](../apps/web/src/import-tree.tsx), rotate only the disclosure chevron. Reveal children immediately, without animating row height. Skip transitions in reduced motion and forced colors.

## Tooltips and appearance

- The [shared select](../packages/ui/select.tsx) and [search picker](../packages/ui/search-picker.tsx) reserve a left-hand check gutter. A committed value and keyboard or pointer cursor remain distinct. Inset the selection and hover fills and ease the check and fills without delaying selection or dismissal. Skip motion for reduced motion and forced colors.
- Sidebar hover changes the fill and ink, not the marker or weight. Only the current page gets the left-edge marker and heavier type; ease both when the page changes. Scroll the sidebar through Settings above the fixed account footer. Keep a solid separator, never a gradient over the links. A calendar day heading can change its surface on hover without moving the column or animating the total.
- [Invoice date hints](../apps/web/src/invoice-dates.tsx) keep the previous weekday in the same grid cell as the next. Fade and slide the previous value up over 150 ms and bring the new value in from below over 210 ms. Announce only the new date. Reduced motion and forced colors switch immediately.
- The [draft save indicator](../apps/web/src/draft-save-status.tsx) keeps a fixed space in the invoice dock. Crossfade its icons over 180 ms and settle the label by 1 px over 160 ms. Keep one “Saving draft…” label through typing and the write. Show “Draft saved” only after confirmation. Warnings, reduced motion and forced colors switch immediately.
- The [copied payment link](../apps/web/src/payment-links.css) opens from the left of its row over 230 ms. Keep it disabled while finding the icon. Switching an existing link changes its colors in place over 150 ms. Reduced motion and forced colors switch immediately.
- The shared workspace header remains visible with a solid lower border when pinned. On scrolling pages, collapse its description after leaving the top and reveal it on return. In the invoice editor the filters and floating dock stay in place. Opening a draft via Set payment brings the payment instructions into view without moving the side preview. The divider follows a drag directly; ease the grip on hover and release, and the split on keyboard changes and reset. Reduced motion and forced colors switch immediately.
- Apply checkbox feedback to the native check itself. The label, focus ring and hit area must stay put. A selected entry isn’t a confirmed import, issued invoice or payment.
- Use [Tooltip](../packages/ui/tooltip.tsx) as the button, with `tip` for its label or an explicit `aria-label` when the hint adds detail. Calendar events project a richer, non-interactive `detail` slot. Keep the action usable without the tooltip. Do not add a second `title` or intercept arbitrary elements.
- The browser handles hover, keyboard focus, pointer transfer, Escape and dismissal with `interestfor` and a hint popover. Browsers without the required support get a native `title` instead. Keyboard focus opens immediately; hover waits 320ms. The tooltip fades and travels 2px over 110ms. The [browser test](../tests/browser.ts) covers hover transfer, Escape, keyboard navigation and collapsed navigation.
- The [appearance control](../packages/ui/appearance.css) moves the selection ring over 220ms and rotates the sun and moon over 260ms. A [theme transition](../packages/ui/theme.ts) reveals the complete new palette over the old one rather than interpolating both through low-contrast gray. System changes use the same path. At 780px and wider, sign-in and setup pin the control vertically beside the form. Reduced motion, forced colors and browsers without view transitions switch immediately.
- The extension eases its side-panel content in without changing the panel dimensions during loading. Chrome owns the side-panel frame, placement and native open/close transition.

## Why these limits

- [Carbon](https://carbondesignsystem.com/elements/motion/overview/) suggests 90–120 ms and ease-out for input feedback. We use `--motion-feedback: 110ms` and `--motion-ease: ease-out`, with no delay. [Apple](https://developer.apple.com/design/human-interface-guidelines/motion.md) advises restraint for repeated actions and letting people interrupt feedback. Never wait for [`transitionend`](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Transitions/Using); cancellation can skip it.
- [WCAG 2.3.3](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html) concerns movement, not simple color changes. We use [C39’s static-first approach](https://www.w3.org/WAI/WCAG22/Techniques/css/C39). Hover feedback requires a [hover-capable](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/hover), [fine](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/pointer) pointer; theme, selection and side-panel entrance also work on touch. All skip movement with reduced motion or [forced colors](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/forced-colors).
- Press, selection and [keyboard focus](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html) are immediate. Setting duration to zero can leave an existing transition running. [Removing the property](https://www.w3.org/TR/css-transitions-1/#starting) cancels it, including when preferences change mid-hover.
- A direct background transition briefly put dark-mode navigation text on white (1.61:1). Instead, a [typed percentage](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@property) mixes only the [current palette](implementation.md#personal-appearance-and-white-label-colors). Color changes still require paint. [Check repaint areas](https://web.dev/articles/animations-guide); reserve layout-size animation for bounded disclosures such as the setup follow-ups and header description. Do not animate or promote whole lists to layers.

**Offline check:** In synthetic Chromium 159 fixtures (workspace 320, 736 and 1,016 px; popup 366 px), control bounds stayed fixed during hover. All 1,100 text contrast samples across both themes exceeded 6.2:1. Recheck actual builds and custom palettes separately.

## Next, in priority order

1. **Calendar detail:** keep the [hover and focus checks](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html) in the release rehearsal, including magnification, long text, touch and fallback browsers.
2. **Side-panel day strip:** recheck adjacent-day smooth scrolling, larger jumps and reduced motion while loading older days. Never override manual scrolling.
3. **Grouped Day entries:** rotate only a disclosure chevron. Update `aria-expanded` and show intervals immediately; don’t animate row height.

**Keep still:** elapsed time and running indicators, amounts, budget fills, project colors, other status and error messages, confirmations, polling updates and printed documents. A press never implies that a write succeeded.
