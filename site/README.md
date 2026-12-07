# Documentation site

The source of <https://mrbogomips.github.io/filierai/>, the FilierAI documentation, in English (at the root) and
Italian (under `it/`). It documents the latest release only.

It is an Astro site on Starlight, themed and checked by the MrBogomips site platform: `@mrbogomips/theme` gives the
look, the header and footer, the language switch and the theme toggles; `@mrbogomips/seo` gives the metadata, the
sitemap, `llms.txt`, the Markdown copies and the gates. The site's URL, base path, languages, mark and inks come from
its entry, `filierai`, in the platform's registry of sites. The site has its own `package.json` and lockfile, and uses Node
and pnpm.

## Build and preview

Requirements: Node 24 and pnpm 11.

```sh
cd site
pnpm install
pnpm test                   # tests of the build helpers
pnpm build                  # astro build and the platform's build checks
pnpm preview                # http://localhost:4321/filierai/
```

The platform's packages are private on GitHub Packages: a maintainer reads them with a classic token that has only
`read:packages`, in the user-level `~/.npmrc`, never in the repository; the site's own `.npmrc` only names the
registry of the `@mrbogomips` scope. Only maintainers with access to these packages can build the site locally;
anyone can propose a page change through a pull request.

The build needs the `filierai` entry in the platform's registry of sites, in the `@mrbogomips/seo` version the site
pins. Until that entry is released, `pnpm build` fails with `site "filierai" is not in the registry`.

## Gates

```sh
pnpm exec mrbogomips-seo check:static dist --site filierai
pnpm exec mrbogomips-seo check:browser dist --site filierai    # needs: pnpm exec playwright install chromium
pnpm exec mrbogomips-seo check:previews dist --site filierai
```

## Publishing

`.github/workflows/pages.yml` builds the site, runs the gates and deploys `site/dist/` to GitHub Pages. For now it
runs only when started by hand from the Actions tab; it will run on every push to `main` that touches the site once
the registry entry is released.

## Writing a page

A page is an MDX or Markdown file under `src/content/docs/` with a `title` and a `description` of 70 to 160 characters. The
title, with the " · FilierAI" suffix the site adds, is 30 to 60 characters: at most 49 for the title itself. The home
page's title is built from the site's value proposition instead, so the limit does not apply to `index.mdx`. Every
page has an Italian twin with the same file name under `it/`, except `404.md`: do not add `it/404.md`.

- **Version.** A page that describes the plugin says which version it documents, with the `Version` component,
  which reads `.claude-plugin/plugin.json`. Never write the version by hand.
- **Sources.** The pages describe what the plugin does, checked against its files. No requirement, decision or
  ticket IDs in the text.
- **Headings** carry a fixed anchor before their text: `## <a id="status" />Status`. The Italian page keeps the same
  anchors, so links to a heading work in both languages.
- **Links** between pages are absolute paths with the base and a final slash: `/filierai/<page>/`, and
  `/filierai/it/<page>/` in Italian.
- **Callouts**: `:::note`, `:::tip`, `:::caution`. Code fences always name a language (`text` for plain output).
