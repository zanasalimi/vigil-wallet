# Vigil design system

<img src="brand/vigil-app-icon.svg" width="72" alt="Vigil app icon">

The visual and interaction language of Vigil. One source of truth for brand, tokens,
components and motion, shared by design and the mobile app.

| Document | Covers |
| --- | --- |
| [Brand](brand.md) | Logo, the guardian, voice, naming |
| [Foundations](foundations.md) | Colour, typography, numbers, spacing, radius, iconography, accessibility |
| [Motion and haptics](motion.md) | Springs, press physics, transitions, haptics, reduced motion |
| [Components](components.md) | Anatomy, variants, states and platform behaviour of every component |
| [Patterns](patterns.md) | Risk communication, signing, errors, empty states, copy |
| [`tokens.json`](tokens.json) | Machine-readable tokens in the W3C Design Tokens format |

## Principles

1. **Calm until it matters.** The interface is quiet black and white. Colour is reserved
   for meaning: green is safe, amber needs attention, red stops you. If everything is
   highlighted, nothing is.
2. **Say what will happen.** Before anything is signed the user sees, in plain words,
   what leaves the wallet, what arrives and who gets permission to do what.
3. **Friction matches risk.** Safe actions are one tap. Uncertain ones ask for intent.
   Dangerous ones are blocked, not merely discouraged.
4. **Physical, never decorative.** Everything moves on springs and responds to the finger.
   Motion explains cause and effect; it never delays the user.
5. **Native on both platforms.** One brand, but iOS feels like iOS and Android feels like
   Android: navigation, sheets, haptics and system type scaling follow each platform.

## Using tokens

Components consume **semantic** tokens (`semantic.text.secondary`), never primitives
(`color.gray.700`) and never raw values. A value that is not in `tokens.json` does not
belong in a component; add the token first.

Vigil ships a single dark theme. Because components only reference semantic tokens, a
light theme is a token change, not a component change.
