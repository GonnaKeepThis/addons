# Contributing

Thanks for wanting to make GonnaKeepThis better. Bug reports, fixes and ideas
are all welcome.

## Reporting a bug

Open an issue with what you did, what you expected and what happened, the
browser and its version, and the add-on's version (Control Center, at the
bottom). In the add-on, Control Center > Help > Report a problem writes a
report you can paste: it shows you everything in it first, and has no
addresses, file paths or keys. Never paste a key, a bucket secret or a
picture you don't want public.

A security problem goes by mail instead: [SECURITY.md](SECURITY.md).

## Changing code

```sh
pnpm install
pnpm dev        # Chrome with the add-on loaded and hot reload
pnpm quick      # while working: unit tests and typecheck for what changed
pnpm land       # before you send it: everything pnpm check does, plus the browser checks your change touches
```

The README's "For developers" part maps the code. A few rules hold
everywhere, and the tests enforce most of them:

- **Stored formats never break.** Records are read through `readCapture()`
  (`packages/core/src/migrate.ts`). Any change to a stored shape bumps
  `CAPTURE_SCHEMA_VERSION`, adds a migration and adds saved-library fixtures
  (`packages/compat`). `docs/formats.md` is a public contract.
- **Nothing leaves the device unasked.** The add-on has no server of its own.
  A change that sends anything anywhere also changes
  `store/privacy-policy.md`, in the same commit.
- **Words come from the glossary** (`apps/extension/ui/copy.ts`), which a test
  checks; the interface never speaks as "we". Colours, fonts and sizes come
  from `apps/extension/ui/tokens.css`; a test fails on hard-coded ones.
- **What changed for people** goes into `CHANGELOG.md`, in the same commit.
- **Commit messages** say in a plain sentence what changed for the person
  using it, not which files moved.
- **Bugs are samples.** When you fix one, look for the same mistake elsewhere.

For a new screen or a change in how something works, open an issue with a
sketch first, so nobody builds something that won't be taken.

## Sign your work

Every commit carries a Developer Certificate of Origin sign-off: a line

```
Signed-off-by: Your Name <you@example.com>
```

which `git commit -s` adds. With it you state that you wrote the change, or
otherwise have the right to submit it under the project's licence, as the
[Developer Certificate of Origin 1.1](https://developercertificate.org/) puts
it. No other agreement to sign.

## Licence

GonnaKeepThis is under the GNU Affero General Public License, version 3
([LICENSE](LICENSE)). By contributing you agree your contribution is under
the same licence.
