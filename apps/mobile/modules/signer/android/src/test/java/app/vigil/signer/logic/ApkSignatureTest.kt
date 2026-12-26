package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class ApkSignatureTest {
  private val release = "AB".repeat(32)
  private val other = "CD".repeat(32)
  private val releaseLower = release.lowercase()

  private fun assess(configured: String, digests: () -> List<String>) = ApkSignature.assess(configured, digests)

  @Test
  fun `a build with no fingerprint configured is unverified, not tampered`() {
    assertEquals(AppState.UnverifiedBuild, assess("") { listOf(other) })
    assertEquals(AppState.UnverifiedBuild, assess("   ") { listOf(other) })
  }

  @Test
  fun `a signer that matches the release fingerprint is verified`() {
    assertEquals(AppState.Verified, assess(release) { listOf(releaseLower) })
  }

  @Test
  fun `colons and case in the configured fingerprint do not matter`() {
    val colons = release.chunked(2).joinToString(":")
    assertEquals(AppState.Verified, assess(colons) { listOf(releaseLower) })
  }

  @Test
  fun `a signer that does not match is tampered`() {
    assertEquals(AppState.Tampered, assess(release) { listOf(other.lowercase()) })
  }

  @Test
  fun `every signer must match, so an added signer is tampered`() {
    assertEquals(AppState.Tampered, assess(release) { listOf(releaseLower, other.lowercase()) })
  }

  @Test
  fun `a rotated release fingerprint is accepted from a list`() {
    assertEquals(AppState.Verified, assess("$release, $other") { listOf(other.lowercase()) })
  }

  @Test
  fun `a signature that cannot be read is unknown, not verified`() {
    assertEquals(AppState.Unknown, assess(release) { emptyList() })
    assertEquals(AppState.Unknown, assess(release) { error("no package info") })
  }

  @Test
  fun `a configured fingerprint that is not a digest is unknown`() {
    assertEquals(AppState.Unknown, assess("not-a-digest") { listOf(releaseLower) })
    assertEquals(AppState.Unknown, assess("ABCD") { listOf(releaseLower) })
    assertEquals(AppState.Unknown, assess("$release, nope") { listOf(releaseLower) })
  }
}
