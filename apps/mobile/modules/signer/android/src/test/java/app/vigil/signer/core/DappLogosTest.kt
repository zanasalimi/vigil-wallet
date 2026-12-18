package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DappLogosTest {
  @Test
  fun `a known site and its subdomains get their logo`() {
    assertEquals(DappLogo.Uniswap, DappLogo.forHost("uniswap.org"))
    assertEquals(DappLogo.Uniswap, DappLogo.forHost("app.uniswap.org"))
    assertEquals(DappLogo.OneInch, DappLogo.forHost("APP.1INCH.IO"))
  }

  @Test
  fun `look-alikes and unknown sites get none`() {
    assertNull(DappLogo.forHost("uniswap.org.evil.com"))
    assertNull(DappLogo.forHost("notuniswap.org"))
    assertNull(DappLogo.forHost("evil.com"))
    assertNull(DappLogo.forHost(""))
  }
}
