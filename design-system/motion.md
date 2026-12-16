# Motion and haptics

Motion in Vigil is physical: things have weight, respond to the finger immediately and
settle naturally. Every animation runs on the UI thread and holds 60 fps on mid-range
Android devices. Interactions are never blocked by an animation; a new gesture interrupts
the current one and continues from its current velocity.

## Springs

Four general springs cover most movement and a few named ones give a gesture its own character.
Durations are a result, not an input.

| Token | Stiffness | Damping | Mass | Use |
| --- | --- | --- | --- | --- |
| `motion.spring.snappy` | 520 | 36 | 1 | Press down, switches, checkboxes, selection |
| `motion.spring.smooth` | 320 | 32 | 1 | Sheets, screen transitions, tab indicators |
| `motion.spring.bouncy` | 420 | 20 | 1 | Press release, toasts, success states |
| `motion.spring.gentle` | 170 | 24 | 1 | Numbers, charts, layout changes |
| `motion.spring.jelly` | 300 | 15 | 1 | Switch knob: wobbles once before it rests |
| `motion.spring.stretch-lead` | 620 | 34 | 1 | Edge of a tab or segment thumb that moves first |
| `motion.spring.stretch-trail` | 260 | 24 | 1 | Edge of the thumb that follows, so the thumb stretches |
| `motion.spring.heavy` | 220 | 30 | 1.6 | Slide to confirm and swipe release: slow to start, hard to stop |
| `motion.spring.shake-field` | 900 | 14 | 1 | Field error kick, rings out in under half a second |
| `motion.spring.blink` | 1100 | 42 | 1 | Eyelids of the guardian mark |
| `motion.spring.shake` | 700 | 7 | 1 | Alarm shake of the guardian mark |

Opacity-only changes use `motion.duration.fade` (160 ms) with `motion.easing.out`.

## Press physics

- **Down:** the control compresses on `snappy`. The depth follows the measured height,
  `clamp(1 - 2 / height, 0.94, 0.985)`, so small controls sink further and large ones feel heavier.
- **Up:** released on `bouncy`, overshooting slightly past 1.
- Moving more than 8 px cancels the press; it was a scroll.
- Disabled controls do not react to presses.

## Transitions

| Element | iOS | Android |
| --- | --- | --- |
| Push | New screen slides in from the right, the previous one drifts left and dims; edge swipe back | Fade with a 10% slide; system and predictive back |
| Sheet | Rises on `smooth`, follows the finger, dismisses on downward fling | Same, with a visible drag handle |
| Dialog | Scales from 0.96 with a fade | Fades with a slight rise |
| Toast and snackbar | Drops from the Dynamic Island area on `bouncy` | Rises from the bottom on `bouncy` |

## Signature moments

- **Splash to lock:** the guardian blinks once, then rises into the lock-screen position
  while the PIN pad fades up in sequence. About 1.1 s, interruptible.
- **Hold to confirm:** used for risky signatures. A ring fills over 1.2 s
  (`motion.duration.hold-to-confirm`); releasing early drains it on `smooth`.
- **Balance and price:** digits roll individually on `gentle`; only digits that change move.
- **Chart:** switching range morphs the line between datasets instead of redrawing it.
- **Error:** fields shake horizontally once on `shake-field`, with a velocity-driven kick, never a loop.
- **Tabs and segments:** the thumb stretches. The edge it travels towards moves on `stretch-lead`,
  the other on `stretch-trail`; dragging across the control selects as the finger passes each segment.
- **Switch:** the knob widens while held and settles on `jelly`.
- **Reduced motion:** read once at boot, before the first frame. Springs become instant, loops stop,
  and the guardian mark holds its mood without blinking.

## Haptics

Haptics confirm, they never decorate. Each one maps to an outcome.

| Event | iOS | Android |
| --- | --- | --- |
| Selection change (pickers, segmented controls) | `selection` | None (weak motors turn ticks into buzz) |
| Primary button press | `impactLight` | `CONFIRM` constant |
| Success (sent, signed, backed up) | `notificationSuccess` | `CONFIRM` |
| Warning shown | `notificationWarning` | `REJECT` |
| Blocked or error | `notificationError` | `REJECT` |
| Hold to confirm starts | `impactLight` | `CONFIRM` constant |
| Each quarter of the hold | `impactSoft` | None (four ticks would buzz) |
| Hold to confirm completes | `notificationSuccess` | `CONFIRM` |

Haptics respect the system setting and are never repeated in a loop.

## Reduced motion

When the system's reduce motion setting is on, every spring is replaced by a
`motion.duration.reduced` (150 ms) cross-fade, the guardian stops following and blinking,
the chart and odometer update instantly, and shaking becomes a colour change. No
information is carried by motion alone.
