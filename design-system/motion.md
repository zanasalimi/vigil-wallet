# Motion and haptics

Motion in Vigil is physical: things have weight, respond to the finger immediately and
settle naturally. Every animation runs on the UI thread and holds 60 fps on mid-range
Android devices. Interactions are never blocked by an animation; a new gesture interrupts
the current one and continues from its current velocity.

## Springs

Four springs cover every movement. Durations are a result, not an input.

| Token | Stiffness | Damping | Mass | Use |
| --- | --- | --- | --- | --- |
| `motion.spring.snappy` | 520 | 36 | 1 | Press down, switches, checkboxes, selection |
| `motion.spring.smooth` | 320 | 32 | 1 | Sheets, screen transitions, tab indicators |
| `motion.spring.bouncy` | 420 | 20 | 1 | Press release, toasts, success states |
| `motion.spring.gentle` | 170 | 24 | 1 | Numbers, charts, layout changes |

Opacity-only changes use `motion.duration.fade` (160 ms) with `motion.easing.out`.

## Press physics

- **Down:** the control compresses on `snappy`. Smaller targets compress more, from
  0.94 for small controls to 0.985 for full-width buttons, so large things feel heavier.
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
- **Error:** fields shake horizontally once, with a velocity-driven spring, never a loop.

## Haptics

Haptics confirm, they never decorate. Each one maps to an outcome.

| Event | iOS | Android |
| --- | --- | --- |
| Selection change (pickers, segmented controls) | `selection` | None (weak motors turn ticks into buzz) |
| Primary button press | `impactLight` | `CONFIRM` constant |
| Success (sent, signed, backed up) | `notificationSuccess` | `CONFIRM` |
| Warning shown | `notificationWarning` | `REJECT` |
| Blocked or error | `notificationError` | `REJECT` |
| Hold to confirm completes | `impactMedium` | `LONG_PRESS` |

Haptics respect the system setting and are never repeated in a loop.

## Reduced motion

When the system's reduce motion setting is on, every spring is replaced by a
`motion.duration.reduced` (150 ms) cross-fade, the guardian stops following and blinking,
the chart and odometer update instantly, and shaking becomes a colour change. No
information is carried by motion alone.
