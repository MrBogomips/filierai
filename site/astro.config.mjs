// The FilierAI documentation on the MrBogomips site platform. The URL, base path, languages, mark and inks come
// from the site's entry ("filierai") in the registry of sites of @mrbogomips/seo; the site adds its title,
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
    sidebar: [
      { label: "Overview", translations: { it: "Panoramica" }, slug: "" },
      { label: "Install", translations: { it: "Installazione" }, slug: "install" },
      {
        label: "Guides",
        translations: { it: "Guide" },
        items: [
          { label: "Check the installation", translations: { it: "Verificare l'installazione" }, slug: "doctor" },
          { label: "Set up a project", translations: { it: "Configurare un progetto" }, slug: "setup" },
          { label: "Close a change", translations: { it: "Chiudere una modifica" }, slug: "close" },
          { label: "Record frictions", translations: { it: "Registrare le frizioni" }, slug: "frictions" },
        ],
      },
      {
        label: "Reference",
        translations: { it: "Riferimento" },
        items: [
          { label: "The filierai/ folder", translations: { it: "La cartella filierai/" }, slug: "project-folder" },
          { label: "Commands", translations: { it: "Comandi" }, slug: "commands" },
        ],
      },
      {
        label: "Reference cases",
        translations: { it: "Casi di riferimento" },
        items: [{ label: "V1 · Equipment register", translations: { it: "V1 · Registro strumenti" }, slug: "cases/v1" }],
      },
    ],
  },
});
