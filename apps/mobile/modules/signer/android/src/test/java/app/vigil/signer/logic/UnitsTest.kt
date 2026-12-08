package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class UnitsTest {
  @Test
  fun `formats base units with the token decimals and commas`() {
    assertEquals("0.001 ETH", Units.format("1000000000000000", 18, "ETH"))
    assertEquals("1,234,567.5 USDC", Units.format("1234567500000", 6, "USDC"))
    assertEquals("5 USDC", Units.format("5000000", 6, "USDC"))
    assertEquals("0 ETH", Units.format("0", 18, "ETH"))
  }

  @Test
  fun `keeps every digit of a value no integer type could hold`() {
    val max = "115792089237316195423570985008687907853269984665640564039457584007913129639935"
    assertEquals(
      "115,792,089,237,316,195,423,570,985,008,687,907,853,269,984,665,640,564,039,457.584007913129639935 ETH",
      Units.format(max, 18, "ETH"),
    )
  }

  @Test
  fun `a token with no decimals shows whole units, and a negative keeps a true minus`() {
    assertEquals("42 PTS", Units.format("42", 0, "PTS"))
    assertEquals("−0.05 ETH", Units.format("-50000000000000000", 18, "ETH"))
  }

  @Test
  fun `refuses anything that is not a decimal integer`() {
    assertNull(Units.format("1.5", 18, "ETH"))
    assertNull(Units.format("", 18, "ETH"))
    assertNull(Units.format("0x10", 18, "ETH"))
  }

  @Test
  fun `rewrites the core's wei wording into the native unit and gwei`() {
    val sends = "Sends 1000000000000000 wei of the network's native currency to 0xAbc"
    assertEquals("Sends 0.001 ETH of the network's native currency to 0xAbc", Units.humaniseWei(sends, "ETH"))
    val fee = "Network fee: at most 23784600000 wei (gas limit 1000 at up to 23784600 wei per gas); transaction number 4"
    assertEquals(
      "Network fee: at most 0.0000000237846 ETH (gas limit 1000 at up to 0.0237846 gwei per gas); transaction number 4",
      Units.humaniseWei(fee, "ETH"),
    )
  }

  @Test
  fun `leaves the sentence alone when the unit is unknown or no figure is raw`() {
    val sends = "Sends 5 wei to 0xAbc"
    assertEquals(sends, Units.humaniseWei(sends, null))
    assertEquals("Sends nothing to 0xAbc", Units.humaniseWei("Sends nothing to 0xAbc", "ETH"))
  }

  @Test
  fun `finds the symbol at the end of a formatted amount`() {
    assertEquals("ETH", Units.symbolOf("0.001 ETH"))
    assertNull(Units.symbolOf("12345"))
  }
}
