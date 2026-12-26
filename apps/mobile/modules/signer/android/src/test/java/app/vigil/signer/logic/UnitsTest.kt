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
  fun `finds the symbol at the end of a formatted amount`() {
    assertEquals("ETH", Units.symbolOf("0.001 ETH"))
    assertNull(Units.symbolOf("12345"))
  }

  @Test
  fun `brief keeps up to four decimals and drops trailing zeros`() {
    assertEquals(Units.Brief("0.0012 ETH", below = false), Units.brief("0.00123456 ETH"))
    assertEquals("0.0013 ETH", Units.brief("0.00125 ETH").text)
    assertEquals("1,234.5 USDC", Units.brief("1,234.5 USDC").text)
    assertEquals("2 ETH", Units.brief("1.99999 ETH").text)
    assertEquals("0.1 ETH", Units.brief("0.09996 ETH").text)
  }

  @Test
  fun `brief never lets a small amount read as zero`() {
    assertEquals(Units.Brief("0.0001 ETH", below = true), Units.brief("0.00000000000084 ETH"))
    assertEquals(Units.Brief("0.0001 ETH", below = true), Units.brief("0.00009999 ETH"))
    assertEquals(Units.Brief("0.0001 ETH", below = false), Units.brief("0.0001 ETH"))
  }

  @Test
  fun `brief leaves a true zero and anything it cannot read as the core wrote it`() {
    assertEquals(Units.Brief("0 ETH", below = false), Units.brief("0 ETH"))
    assertEquals("abc", Units.brief("abc").text)
    assertEquals("12 units of 0x1234", Units.brief("12 units of 0x1234").text)
    assertEquals("−0.5 ETH", Units.brief("−0.5 ETH").text)
  }

  @Test
  fun `brief carries a value no integer type could hold`() {
    assertEquals(
      "115,792,089,237,316,195,423,570,985,008,687,907,853.2698 ETH",
      Units.brief("115,792,089,237,316,195,423,570,985,008,687,907,853.26984 ETH").text,
    )
  }
}
