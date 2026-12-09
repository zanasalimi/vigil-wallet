package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReasonCodeTest {
  @Test
  fun `variants map to their wire names`() {
    assertEquals("eth_sign_unsupported", ReasonCode.wireName("EthSignUnsupported"))
    assertEquals("eip7702_not_allowed", ReasonCode.wireName("Eip7702NotAllowed"))
    assertEquals("hack_flag_red", ReasonCode.wireName("HackFlagRed"))
    assertEquals("simulation_reverted", ReasonCode.wireName("SimulationReverted"))
  }

  @Test
  fun `only codes the app raises may be passed in`() {
    assertTrue("sources_disagree" in ReasonCode.clientRaised)
    assertTrue("spender_is_eoa" in ReasonCode.clientRaised)
    assertTrue("intent_changed" in ReasonCode.clientRaised)
    assertTrue("implementation_changed" in ReasonCode.clientRaised)
    assertFalse("unlimited_approval" in ReasonCode.clientRaised)
    assertFalse("hack_flag_red" in ReasonCode.clientRaised)
  }
}
