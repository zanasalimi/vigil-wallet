package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Test

class IntentTextTest {
  private val holder = "0x12ab" + "0".repeat(32) + "89ef"
  private val usdc = "0x" + "aa".repeat(20)
  private val assets = listOf(AssetData(usdc, "USDC", 6u, true))

  @Test
  fun `a send reads with the token's decimals and a short address`() {
    val text = IntentText.describe(IntentData.Send(IntentAsset.Erc20(usdc), holder, "1500000"), assets, "ETH")
    assertEquals("send 1.5 USDC to 0x12ab…89ef", text)
  }

  @Test
  fun `a native send uses the chain's unit and keeps every digit`() {
    val text = IntentText.describe(IntentData.Send(IntentAsset.Native, holder, "500000000000000000"), emptyList(), "ETH")
    assertEquals("send 0.5 ETH to 0x12ab…89ef", text)
  }

  @Test
  fun `a swap names what is sold, what is bought and the floor`() {
    val text = IntentText.describe(IntentData.Swap(IntentAsset.Erc20(usdc), "100000000", IntentAsset.Native, "20000000000000000"), assets, "ETH")
    assertEquals("swap 100 USDC for ETH, at least 0.02 ETH", text)
  }

  @Test
  fun `an approval, a sign-in and not being sure each read plainly`() {
    assertEquals("approve USDC up to 5 USDC", IntentText.describe(IntentData.Approve(IntentAsset.Erc20(usdc), "5000000"), assets, null))
    assertEquals("approve USDC", IntentText.describe(IntentData.Approve(IntentAsset.Erc20(usdc), null), assets, null))
    assertEquals("sign in", IntentText.describe(IntentData.SignIn, assets, null))
    assertEquals("you weren't sure what this does", IntentText.describe(IntentData.NotSure, assets, null))
  }

  @Test
  fun `an unlisted token falls back to its short address, never a guessed symbol`() {
    val other = "0x" + "bb".repeat(20)
    assertEquals(
      "send 7 units of 0xbbbb…bbbb to 0x12ab…89ef",
      IntentText.describe(IntentData.Send(IntentAsset.Erc20(other), holder, "7"), assets, null),
    )
  }

  @Test
  fun `an unknown native unit shows base units rather than a guess`() {
    assertEquals("send 5 base units to 0x12ab…89ef", IntentText.describe(IntentData.Send(IntentAsset.Native, holder, "5"), emptyList(), null))
  }
}
