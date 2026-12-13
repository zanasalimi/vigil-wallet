package app.vigil.signer.core

import org.junit.Assert.assertEquals
import org.junit.Test

class GuardianReplacementTest {
  private val replacement = GuardianReplacement(
    tx = VaultRequest.Safe(
      safe = "0x1111111111111111111111111111111111111111",
      to = "0x9641d764fc13c8b624c04430c7356c1c7c8102e2",
      value = "0",
      data = byteArrayOf(0xab.toByte(), 0xcd.toByte(), 0x01),
      operation = SafeOperationData.DelegateCall,
      nonce = "7",
    ),
    after = VaultConfigData(
      safe = "0x1111111111111111111111111111111111111111",
      delay = "0x2222222222222222222222222222222222222222",
      canceller = "0x4444444444444444444444444444444444444444",
      owner = "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed",
      guardian = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      cooldownSecs = 86_400u,
      expirationSecs = 604_800u,
    ),
  )

  @Test
  fun `the wire form carries the transaction as lowercase hex and decimal strings`() {
    assertEquals(
      mapOf(
        "tx" to mapOf(
          "safe" to "0x1111111111111111111111111111111111111111",
          "to" to "0x9641d764fc13c8b624c04430c7356c1c7c8102e2",
          "value" to "0",
          "data" to "abcd01",
          "operation" to "delegate_call",
          "nonce" to "7",
        ),
        "config" to mapOf(
          "safe" to "0x1111111111111111111111111111111111111111",
          "delay" to "0x2222222222222222222222222222222222222222",
          "canceller" to "0x4444444444444444444444444444444444444444",
          "owner" to "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed",
          "guardian" to "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
          "cooldownSecs" to 86_400,
          "expirationSecs" to 604_800,
        ),
      ),
      replacement.toWire(),
    )
  }

  @Test
  fun `a call is named call`() {
    val call = GuardianReplacement(
      VaultRequest.Safe(
        replacement.tx.safe, replacement.tx.to, "0", byteArrayOf(), SafeOperationData.Call, "1",
      ),
      replacement.after,
    )
    assertEquals("call", (call.toWire()["tx"] as Map<*, *>)["operation"])
  }
}
