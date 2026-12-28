import type { GuideContent } from "./import-guides.tsx";

export const keyGuide: GuideContent = {
  title: "How to get an API key",
  url: "https://app.clockify.me/user/preferences#advanced",
  linkLabel: "Open Advanced preferences",
  help: "https://clockify.me/help/administration/api-webhook-settings",
  image: new URL("./assets/import/clockify/key.webp", import.meta.url).href,
  alt: "Clockify Preferences with the Advanced tab selected and Manage API keys under API.",
  steps: [
    { action: "Go to", path: "Preferences → Advanced", link: true },
    { action: "Select", path: "Manage API keys → Generate new" },
    { action: "Name the key “Passo Hours import” and select", path: "Generate" },
    {
      action: "Copy the key, paste it here and choose",
      path: "Preview import",
      detail: "You can delete the key in Clockify as soon as the preview loads."
    }
  ],
  note: "The key has your Clockify permissions. Keep it out of chats. Passo Hours only reads data and never saves the key.",
  outputs: [
    {
      art: "projects",
      title: "Your work, organized",
      summary: "Browse clients, projects, tasks and logged hours before importing."
    },
    {
      art: "invoices",
      title: "Billing history",
      summary: "Review invoices, balances and linked time. Save available PDFs privately in Invoices."
    }
  ]
};
