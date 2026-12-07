// The FilierAI documentation on the MrBogomips site harness. The URL, base path, languages, mark and inks come
// from the site's entry ("filierai") in the governed-site registry of @mrbogomips/seo; the site adds its title,
// sidebar and edit link.
import { defineSiteConfig } from "@mrbogomips/theme";

const REPO_URL = "https://github.com/MrBogomips/filierai";

export default defineSiteConfig("filierai", {
  valueProposition: {
    en: "the engineering harness of your project",
    it: "l'harness di ingegneria del tuo progetto",
  },
  starlight: {
    title: "FilierAI",
    social: [{ icon: "github", label: "GitHub", href: REPO_URL }],
    editLink: { baseUrl: `${REPO_URL}/edit/main/site/` },
    sidebar: [{ label: "Overview", translations: { it: "Panoramica" }, slug: "" }],
  },
});
