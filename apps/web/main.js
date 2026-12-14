// Start-up: apply the theme first, then load the editor. A separate file (not an
// inline script) so the page's Content-Security-Policy can forbid inline code.
import { applyTheme } from "../../src/ui/theme.js?v=73";

applyTheme();
import("../../src/ui/app.js?v=92").catch((err) => {
  const el = document.getElementById("status");
  if (el) el.textContent = `Editor failed to start: ${err.message}`;
  console.error(err);
});
