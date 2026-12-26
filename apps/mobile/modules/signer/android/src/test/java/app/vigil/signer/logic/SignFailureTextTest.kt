package app.vigil.signer.logic

import app.vigil.signer.core.SignFailureCode
import app.vigil.signer.ui.Copy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class SignFailureTextTest {
  @Test
  fun `a refused confirmation after a password reads as a wrong password`() {
    val problem = SignFailureText.problem(SignFailureCode.ConfirmationInvalid, usedPassword = true)
    assertEquals(SignProblem.WrongPassword, problem)
    assertEquals("That password isn't right. Nothing was signed. Try again.", SignFailureText.message(problem))
  }

  @Test
  fun `a refused confirmation without a password says it could not confirm it was you`() {
    val problem = SignFailureText.problem(SignFailureCode.ConfirmationInvalid, usedPassword = false)
    assertEquals(SignProblem.NotConfirmed, problem)
    assertEquals("Couldn't confirm it was you. Nothing was signed. Try again.", SignFailureText.message(problem))
  }

  @Test
  fun `a locked core says the wallet locked`() {
    val problem = SignFailureText.problem(SignFailureCode.Locked, usedPassword = true)
    assertEquals(SignProblem.Locked, problem)
    assertEquals(
      "Your wallet locked itself. Nothing was signed. Unlock it and try again.",
      SignFailureText.message(problem),
    )
  }

  @Test
  fun `anything else keeps the general message`() {
    assertEquals(SignProblem.Failed, SignFailureText.problem(SignFailureCode.Internal, usedPassword = true))
    assertEquals(Copy.SIGN_FAILED, SignFailureText.message(SignProblem.Failed))
  }

  @Test
  fun `every problem has its own words`() {
    val all = SignProblem.entries.map(SignFailureText::message)
    assertEquals(all.size, all.toSet().size)
    all.forEach { assertNotEquals("", it) }
  }
}
