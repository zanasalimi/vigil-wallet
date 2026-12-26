package app.vigil.signer.core

/**
 * An address the way the kit lays it out for reading: the prefix with the first four digits, then groups of
 * four, in rows of five, with the first and last groups emphasised because look-alike addresses match there.
 */
object AddressGroups {
  class Group(val text: String, val emphasised: Boolean)

  private const val PREFIX = 6
  private const val SIZE = 4
  private const val PER_ROW = 5

  fun rows(address: String): List<List<Group>> {
    if (address.length <= PREFIX) return listOf(listOf(Group(address, false)))
    val texts = listOf(address.substring(0, PREFIX)) + address.substring(PREFIX).chunked(SIZE)
    return texts.mapIndexed { index, text -> Group(text, index == 0 || index == texts.lastIndex) }.chunked(PER_ROW)
  }
}
