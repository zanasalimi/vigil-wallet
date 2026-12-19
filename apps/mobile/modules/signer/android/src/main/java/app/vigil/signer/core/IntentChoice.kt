package app.vigil.signer.core

/**
 * One answer to "What were you trying to do?". The core writes [label] and picks [id]; native code
 * shows the label as it is and hands the id back, and never parses either.
 */
data class IntentChip(val id: String, val label: String)

/**
 * The core's verdict on one pick. [prepared] is the decision for the request with that pick folded
 * in, so its digests are the ones a signature must be confirmed against. [blocked] means the pick
 * ruled the request out, and the sheet asks again instead of offering a control.
 */
class ChoiceResult(
  /** What the core stands behind for this pick. It goes into the context the signature is made with. */
  val intent: IntentData,
  val status: IntentComparison?,
  val holdRequired: Boolean,
  val blocked: Boolean,
  val prepared: Prepared,
)
