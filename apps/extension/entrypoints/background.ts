import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";

export default defineBackground(() => {
  // Chrome owns the panel and its position. This grants no page access.
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((error) => {
    console.error("Could not configure the Passo Hours side panel.", error);
  });
});
