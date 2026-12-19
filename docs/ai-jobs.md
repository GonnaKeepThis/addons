# Who does each AI job

One mechanism decides, for every job a model does, which engine does it on
this device. It lives in `apps/extension/lib/ai-core`.

- **A job** is something the product wants done: translate a caption, describe
  a picture, turn a sentence into numbers. `jobs.ts` is the table of all of
  them, including the ones not wired yet.
- **An engine** does jobs: plain rules, the browser's own translator, a model
  of ours on this device, or one of the person's connections (Claude, Gemini,
  an OpenAI-compatible address, a server on their own computer, or one a
  build's extras bring, `"extra"`).
- **A way** is the engine for a job on this device now. `resolve(job, facts)`
  works it out. It is pure, and never stored.

## The rules

1. **Down is silent, out is asked.** Falling to a lesser engine on this device
   needs nothing from the person. A way that sends something new off the device
   is returned only with their yes: a press beside a line that says what leaves
   (`asks: "click"`), or a stored yes per connection and per kind of thing sent
   (`asks: "once"`, `facts.agreed`). A server on the person's own computer sends
   nothing and is never asked about.
2. **The device proves itself.** A model of ours counts as ready only after it
   passed its test here (`LocalState`).
3. **Choices travel, abilities don't.** Choices sync; facts are gathered per
   device. A choice that cannot be met here steps down (`unmet`).
4. **Features step down by need.** With no model at all, everything that needs
   none still works. That device is a line in the test like any other.
5. **Money and bulk are never automatic.** A paid connection asked to work on
   more than `BULK` things throws `EstimateFirst` until the caller passes
   `agreedToMany`.
6. **What a model made says who made it**, so a better engine can redo it.

## The one door

`door(deps)(job, engines, input, options)` is how a screen reaches a model. It
resolves the way, tries the next way when an engine cannot take the input
(`CannotTake`), scrubs other people's words on the way to a paid connection,
holds the job's time limit, and notes the call in the ledger
(`gonnakeepthis:ai-ledger`, this device only).

Every call to a model goes through it: caption translation
(`lib/translate.ts`), tagging (`lib/enrich.ts`) and the picture tools in Make
(`lib/picture-ai.ts`). `one-door.test.ts` reads the source and fails when
anything else reaches a provider; the only exceptions are the one-picture
checks a person runs while connecting an AI. The AI sheet's list of what each
connection does (`aiFeatures`) reads from `resolve` too.

## Which keeps an AI may read

`lib/ai-core/reads.ts` is the whole rule, and it is asked when something is
about to be sent, never stored on the keep:

1. A keep the person marked **not for AI** (`user.notForAi`) is never sent,
   not even when asked for.
2. A press for one keep ("Ask AI about this one") is the yes for that keep.
   Only the picture goes, without where it is from.
3. A closed corner of a site (a private Reddit community, `source.closed`; a
   message page) is never read by itself.
4. Otherwise the keep is read when its source is switched on in the AI
   settings (`AiSettings.reads`, Reddit by default; chats, the person's files
   and every other site are off until switched on). A keep seen in several
   places is read when one of them is on, and only that place's words go.

The rule is about an AI somewhere else. A model on this device or a server on
the person's own network reads everything. The door holds a job back
(`HeldBack`) for every job that sends by itself (`asks: "once"`); a tool the
person clicks on one picture (`asks: "click"`) runs, and its line says what
leaves. A connection the extras bring (engine `extra`) is stricter: the door never gives it a
keep marked not for AI, not even on a click; a key of the person's own still takes
it on the click, and a way on the device still serves it (down is silent). A Reddit keep whose community Reddit will not name is not sent until
the thread can be read or the person asks for that keep.

`reads-words.ts` holds the one wording for all of this: the picture card's AI
row, the keep's AI panel, the library's Show entries, the AI sheet's line.
Nothing of it is drawn while no AI that is somewhere else is connected.

## Changing it

- A new job: a row in `JOBS`, a line in the table of `resolve.test.ts`.
- A new kind of device or connection: a column there.
- `resolve.test.ts` also checks the rules over every mix of models,
  connections, switches and choices. A change that breaks a rule fails there.

## An AI a build's extras bring

A build's extras may bring one more connection (`lib/extras/types.ts`
`ExtraAi`), held in memory as `"extra"` and never written into the AI record:
the extras keep the choice of it in keys of their own (`ExtraAi.keys`), lay it
over the record when it is read (`ExtraAi.lay`) and take it out again when it
is written (`ExtraAi.writes`). A record that names a connection this build
does not know reads as off, every key kept. Every rule above holds for it: it
is not staying, so "not for AI" and the source list apply, and the door never
gives it a keep marked not for AI (`marked`), not even on a click.
