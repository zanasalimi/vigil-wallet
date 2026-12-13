package app.vigil.signer.core

import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Runs the vectors both platforms share: what a sealed record may contain, and how its transitions
 * behave. The same file is run by the Swift tests, so a rule changed on one platform and not on the
 * other fails there instead of shipping.
 */
class RecordConformanceTest {
  private val vectors = JSONObject(File("../conformance/record-vectors.json").readText())
  private val defs = vectors.getJSONObject("defs")

  private fun expand(value: Any?): Any? =
    when (value) {
      is JSONObject ->
        if (value.has("\$ref")) {
          expand(JSONObject(defs.getJSONObject(value.getString("\$ref")).toString()))
        } else {
          JSONObject().also { copy -> value.keys().forEach { copy.put(it, expand(value.get(it))) } }
        }
      is JSONArray -> JSONArray().also { copy -> (0 until value.length()).forEach { copy.put(expand(value.get(it))) } }
      else -> value
    }

  private fun section(value: Any?): JSONObject = expand(value) as JSONObject

  private fun document(section: JSONObject) = JSONObject().put("native", section).toString().toByteArray()

  private fun record(section: JSONObject) = PairedRecord.readStrict(document(section))

  private fun pinOf(entry: Any?): VaultPin =
    record(JSONObject().put("vaults", JSONArray().put(expand(entry)))).vaults.single()

  @Test
  fun `the pin limit is the one both platforms and the restore scan share`() {
    assertEquals(vectors.getInt("maxVaults"), PairedRecord.MAX_VAULTS)
  }

  @Test
  fun `every record the vectors call valid reads and survives a write, and every other is unreadable`() {
    val records = vectors.getJSONArray("records")
    assertTrue(records.length() > 0)
    for (index in 0 until records.length()) {
      val case = records.getJSONObject(index)
      val name = case.getString("name")
      val body = section(case.get("section"))
      if (case.getBoolean("valid")) {
        val read = record(body)
        assertEquals(name, read, PairedRecord.readStrict(PairedRecord.write(null, read)))
      } else {
        assertThrows(name, PairedRecordUnreadable::class.java) { record(body) }
      }
    }
  }

  @Test
  fun `every transition does what the vectors say`() {
    val cases = vectors.getJSONArray("transitions")
    assertTrue(cases.length() > 0)
    for (index in 0 until cases.length()) {
      val case = cases.getJSONObject(index)
      val name = case.getString("name")
      val start = record(section(case.get("start")))
      val args = case.getJSONObject("args")
      val run = {
        when (val op = case.getString("op")) {
          "withProvisional" -> start.withProvisional(pinOf(args.get("pin")))
          "promoted" -> start.promoted(args.getString("key"))
          "withReplacement" -> start.withReplacement(pinOf(args.get("pin")), args.optString("nonce", "0"))
          "withCosigned" -> start.withCosigned(args.getString("key"))
          "replaced" -> start.replaced(args.getString("key"))
          "handedOver" -> start.handedOver(args.getString("key"))
          "abandoned" -> start.abandoned()
          else -> throw AssertionError("unknown operation $op")
        }
      }
      val expected = expand(case.get("expect")) as JSONObject
      if (expected.has("failure")) {
        assertEquals(name, expected.getString("failure"), assertThrows(name, PairFailure::class.java) { run() }.code.name)
      } else {
        assertEquals(name, record(expected), run())
      }
    }
  }
}
