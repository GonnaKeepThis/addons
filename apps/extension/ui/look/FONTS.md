# Bundled typefaces

All four are under the SIL Open Font License 1.1. The licence text ships in
each package (`node_modules/<package>/LICENSE`) and is copied next to this
file as `OFL-<name>.txt`. Only the Latin and Latin Extended subsets are
bundled; `fonts.test.ts` checks that Romanian ș ț Ș Ț ă Ă â Â î Î exist in
every file that `fonts.css` names.

| Family in CSS   | Typeface      | Package                          | Used for                        |
| --------------- | ------------- | -------------------------------- | ------------------------------- |
| GK Newsreader   | Newsreader    | @fontsource-variable/newsreader  | Day: titles and prose           |
| GK Plex Mono    | IBM Plex Mono | @fontsource/ibm-plex-mono        | Day: facts                      |
| GK Archivo      | Archivo       | @fontsource-variable/archivo     | Night: titles (heavy) and prose |
| GK Space Mono   | Space Mono    | @fontsource/space-mono           | Night: facts                    |
