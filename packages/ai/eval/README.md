# Tagging eval

Measures the tagging prompt so changes to `src/prompt.ts` can be compared
instead of eyeballed. Each fixture is a saved item's conversation plus loose
expectations (any of a few right intents, none of the obvious wrong ones,
an accepted meme name, words that must be read from the image).

```sh
# Offline: replay recorded model outputs (fails if none are recorded yet)
pnpm --filter @gonnakeepthis/ai eval

# Live, spends a few cents: run against a real model and record its answers
ANTHROPIC_API_KEY=... pnpm --filter @gonnakeepthis/ai eval --provider anthropic --model claude-haiku-5-5 --record

# Any OpenAI-compatible server
OPENAI_BASE_URL=https://openrouter.ai/api/v1 OPENAI_API_KEY=... pnpm --filter @gonnakeepthis/ai eval --provider openai --model some/model
```

Each run writes `reports/<provider>__<model>.json` (not committed) and
prints the change against the previous report for the same combination, so
"did this prompt edit help" is one command before and one after.

Images: fixtures may name a file in `images/` (not committed: memes are
other people's pictures). Without the file the case runs on the conversation
alone and its image checks (meme name, text in the image) are skipped. Drop
your own copies in to score those checks.

The fixtures are authored, not sampled from real traffic. Replace or extend
them with real saved items (export from the library) as soon as there are
enough; seventeen hand-written cases catch regressions, not quality. Five of them (ironic-thumbs-up and after) test reading internet culture: irony, a crying GIF that means laughing, a meme newer than the model that only the replies name (`anyTag`), a name two comments up, a community whose celebration is mockery.
