# 0027. Native tokens and copy generated from one source

- Status: Proposed
- Date: 2026-12-15

## Context

The screens that matter most are native: the confirmation sheet, the password entry, the recovery
phrase and the windows where the user vouches for an address. Their colours, sizes and text are
kept by hand in Kotlin and again in Swift, while the React Native screens use tokens generated
from `design-system/tokens.json`. The three drift: font sizes are hard-coded, springs differ,
and the same warning reads differently on each platform. Native warnings must also not be
something JavaScript can change at run time, or a modified bundle could reword the sheet the
user decides on.

## Decision

- `design-system/tokens.json` stays the only source of tokens. The existing theme generator also
  writes `Tokens.kt` and `Tokens.swift` into the signer module: colours, type scale, spacing,
  radii and springs, including the shake springs.
- Native copy lives in one source file next to the app's copy files. A generator writes Kotlin
  and Swift string tables from it. Plurals and placeholders are typed, so a missing argument
  fails the build.
- Generated files are committed. CI regenerates them and fails on any difference.
- Native text is compiled into the app. JavaScript never passes text for a native window to
  show; it passes enum values the native side maps to its own strings, as the sign outcome
  already does. Placeholders are positional and typed, and are filled only from values the core
  or native code produced, after the core's Unicode normalisation, so a dapp name or token symbol
  with direction controls or format specifiers renders literally.
- Keys under `sheet.`, `blocked.`, `refusal.`, `device.`, `words.` and `duress.` are
  security copy. A change to them needs a security review. CI fails if any blocked reason the
  core can return has no native text.

## Consequences

- A token or wording change is one edit and lands on both platforms and in React Native at once.
- Native screens follow system font scaling from the generated type scale, not fixed sizes.
- Translation later means one more column in one file.

## Alternatives considered

- **Pass tokens and copy from JavaScript at run time:** one source, but the sheet's wording would
  then depend on the bundle it is meant to be independent of.
- **Keep native files by hand with a lint that compares them:** catches drift after the fact and
  still needs two edits per change.
