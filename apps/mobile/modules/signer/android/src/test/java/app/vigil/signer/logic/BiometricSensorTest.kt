package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class BiometricSensorTest {
  @Test
  fun `a sensor is named by what the phone has`() {
    assertEquals(BiometricSensor.Fingerprint, BiometricSensor.of(hasFingerprint = true, hasFace = false))
    assertEquals(BiometricSensor.Face, BiometricSensor.of(hasFingerprint = false, hasFace = true))
    assertEquals(BiometricSensor.None, BiometricSensor.of(hasFingerprint = false, hasFace = false))
  }

  @Test
  fun `a phone with both is named for the fingerprint`() {
    assertEquals(BiometricSensor.Fingerprint, BiometricSensor.of(hasFingerprint = true, hasFace = true))
  }

  @Test
  fun `the wire names are the contract's`() {
    assertEquals(listOf("face", "fingerprint", "none"), BiometricSensor.entries.map { it.wire })
  }
}
