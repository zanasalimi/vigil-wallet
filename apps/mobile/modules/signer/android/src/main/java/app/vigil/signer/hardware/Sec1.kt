package app.vigil.signer.hardware

import java.math.BigInteger

/** Encodes the presence public keys the way the core stores them: 65-byte SEC1, uncompressed. */
object Sec1 {
  const val SIZE = 65
  private const val COORDINATE = 32

  fun uncompressed(x: BigInteger, y: BigInteger): ByteArray {
    val out = ByteArray(SIZE)
    out[0] = 0x04
    coordinate(x).copyInto(out, 1)
    coordinate(y).copyInto(out, 1 + COORDINATE)
    return out
  }

  private fun coordinate(value: BigInteger): ByteArray {
    val raw = value.toByteArray().dropWhile { it == 0.toByte() }
    require(raw.size <= COORDINATE && value.signum() >= 0) { "coordinate does not fit a P-256 point" }
    return ByteArray(COORDINATE - raw.size) + raw
  }
}
