package app.vigil.signer.logic

import app.vigil.signer.core.SignFailureCode
import app.vigil.signer.ui.Copy

/** Why a confirmed signature did not happen, in terms the person can act on. */
enum class SignProblem { WrongPassword, NotConfirmed, Locked, Failed }

object SignFailureText {
  /**
   * The core answers a wrong password and a changed sheet with the same code; the caller has already
   * told those apart by rebuilding the sheet, so a confirmation refused here is about who confirmed.
   */
  fun problem(code: SignFailureCode, usedPassword: Boolean): SignProblem =
    when (code) {
      SignFailureCode.ConfirmationInvalid -> if (usedPassword) SignProblem.WrongPassword else SignProblem.NotConfirmed
      SignFailureCode.Locked -> SignProblem.Locked
      SignFailureCode.Refused, SignFailureCode.Blocked, SignFailureCode.Internal -> SignProblem.Failed
    }

  fun message(problem: SignProblem): String =
    when (problem) {
      SignProblem.WrongPassword -> Copy.SIGN_WRONG_PASSWORD
      SignProblem.NotConfirmed -> Copy.SIGN_NOT_CONFIRMED
      SignProblem.Locked -> Copy.SIGN_LOCKED
      SignProblem.Failed -> Copy.SIGN_FAILED
    }
}
