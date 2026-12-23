# Passo Hours email design

This directory contains the HTML that Supabase Auth renders, not web components. Keep each message about one action. Use the full product name, a short heading and direct instructions. Omit marketing, account details and unneeded personal data.

## Sign-in contract

- Both `confirmation` (first sign-in) and `magic_link` (returning sign-in) in [the local config](../config.toml) use [otp.html](otp.html). Keep both subjects static and consistent. Match the configured length and expiry (six digits, 600 seconds) in the copy, tests and any separately configured hosted project.
- Use [Supabase’s `{{ .Token }}`](https://supabase.com/docs/guides/auth/auth-email-templates) once, as visible left-to-right text on its own line under the sign-in instructions. No confirmation URL, token hash, hidden duplicates or token in the subject, title, preheader or attributes. Write a useful, non-sensitive preheader; inboxes can still generate their own snippets from the body.
- Make the whole code one selectable string, including any leading zero. Use CSS for digit spacing, never spaces, punctuation, invisible characters or separate boxes. `user-select: all` is optional help, not a clipboard action. No scripts, forms, fake buttons, remote assets or tracking.
- Explain where to enter the code, when it expires, not to share it and what to do if the request was unexpected. Keep this reading order when all styles are removed. The [local template config](https://supabase.com/docs/guides/local-development/customizing-email-templates) takes HTML, not a separate plain-text body. Don’t assume a `text/plain` MIME part from a readable text preview.

## Design for the fallback first

- Mirror the [Hours palette](../../packages/ui/styles.css) with literal, opaque color pairs. Use paper or charcoal around a single card, ink for headings and cocoa or peach on a soft panel for the code. Meet [the 4.5:1 text minimum](../../docs/implementation.md#personal-appearance-and-white-label-colors) in both modes.
- Use live text with system sans-serif fallbacks and tabular or monospaced digits. Aim for 16px body text and 1.5 line height. The two decorative capsules follow [the original mark](../../apps/web/src/assets/brand/feet.svg); the text wordmark must stand on its own if the shapes disappear. Don’t load fonts or depend on SVG support.
- Use fluid, single-column `role="presentation"` tables, cell padding and inline styles. Keep the reading width near 520px, but expect wider cards and square corners in classic Outlook. Don’t rely on conditional comments: [Go HTML templates strip comments](https://pkg.go.dev/html/template).
- Use `<head>` styles only for enhancements. [Gmail’s CSS rules](https://developers.google.com/workspace/gmail/design/css) exclude `prefers-color-scheme` and `user-select`; some clients remove entire style blocks or recolor the message. Don’t try to force light mode.

## Native assistance is optional

[Gmail actions](https://developers.google.com/workspace/gmail/markup/actions/actions-overview) don’t document a sender trigger for “Copy code”. [Chrome desktop](https://support.google.com/chrome/answer/142893?co=GENIE.Platform%3DDesktop&hl=en) can offer codes from Gmail with the relevant smart features, autofill settings and user approval. [Apple documents Safari AutoFill from Mail](https://www.apple.com/au/ios/ios-17/pdf/iOS_All_Features_PDF_AU.pdf). [Windows notification code detection](https://blogs.windows.com/windows-insider/2023/02/09/announcing-windows-11-insider-preview-build-25295/) is best effort, not an Outlook markup API.

Keep manual entry and paste working in a single labeled [web input with `autocomplete="one-time-code"`](https://developer.apple.com/documentation/security/enabling-password-autofill-on-an-html-input-element). Don’t append a domain and a second code: [WebOTP](https://developer.chrome.com/docs/identity/web-apis/web-otp) is for SMS.

## Check from the repository root

```sh
pnpm test tests/otp-email.test.ts
node tests/otp-email-browser.ts
```

The second command needs Playwright Chromium or `CHROMIUM_PATH` pointing to a compatible executable. It substitutes a synthetic code offline and checks selection and width. Inspect `.local/otp-email/` at 320px and 736px in light, dark, inline-only and unstyled versions. Neither command needs a server, inbox or restart. Never use real codes in previews.

These are not inbox tests. Before release, separately verify both flows, text extraction, copy/paste, dark-mode changes and mobile sizing in actual supported clients with approved test accounts. [Local config changes require a Supabase restart](https://supabase.com/docs/guides/local-development/cli/config); coordinate it with the stack owner. Don’t interrupt an active session.
