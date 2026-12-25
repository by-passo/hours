export function emailCode(message: { Text?: string; HTML?: string }) {
  // Supabase sends HTML. Mailpit may omit the text preview. Match only the
  // template's code element so six-digit CSS colors cannot pass as a code.
  return (
    message.HTML?.match(/<strong\b[^>]*>\s*(\d{6})\s*<\/strong\s*>/i)?.[1] ?? message.Text?.match(/\b\d{6}\b/)?.[0]
  );
}
