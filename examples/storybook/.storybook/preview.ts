// Import the CSS variables exported from Lantu (or lantu-theme.css for Tailwind v4).
// In a real project, copy or sync the file next to your styles.
import "../src/styles/lantu-tokens.css";

const preview = {
  parameters: {
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } }
  }
};

export default preview;
