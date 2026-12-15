package app.vigil.signer.ui

// The parts of the copy that are logic rather than text. The text itself is generated into Copy.

/** Two groups of three read faster and are harder to mix up when two people compare them. */
internal fun Copy.groupedCode(digits: String) =
  if (digits.length == 6) "${digits.take(3)} ${digits.drop(3)}" else digits

internal fun Copy.spokenCode(digits: String) =
  groupedCode(digits).map { if (it == ' ') "," else it.toString() }.joinToString(" ")

internal fun Copy.moreChecks(count: Int) = if (count == 1) MORE_CHECKS_ONE else moreChecksOther(count)

/** One plain sentence per reason code. Unknown codes fall back, so a new code is never shown as nothing. */
internal fun Copy.reason(code: String): String? = reasons[code]

// The reasons of a guarded request are about a change the user started, so "Vigil blocks it" would be wrong.
internal fun Copy.guardedReason(code: String): String =
  guardedReasons[code] ?: reason(code) ?: GENERIC_CAUTION
