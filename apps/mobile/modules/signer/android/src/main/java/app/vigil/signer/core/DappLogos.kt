package app.vigil.signer.core

/** The sites whose logos ship inside the module. A site never supplies its own picture. */
enum class DappLogo(val domain: String) {
  Uniswap("uniswap.org"),
  Aave("aave.com"),
  OpenSea("opensea.io"),
  OneInch("1inch.io"),
  Curve("curve.fi"),
  ;

  companion object {
    /**
     * The logo for a domain Vigil has checked, or null for any other. Only the checked address
     * counts: the name an app gives itself never reaches here, and a look-alike such as
     * `uniswap.org.evil.com` or `notuniswap.org` matches nothing.
     */
    fun forHost(host: String): DappLogo? {
      val lower = host.trim().lowercase()
      return entries.firstOrNull { lower == it.domain || lower.endsWith(".${it.domain}") }
    }
  }
}
