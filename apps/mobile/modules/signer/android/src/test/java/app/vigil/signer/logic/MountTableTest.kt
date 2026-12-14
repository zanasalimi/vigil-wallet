package app.vigil.signer.logic

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MountTableTest {
  @Test
  fun `a read-only system partition is not writable`() {
    val lines = listOf(
      "/dev/block/dm-0 / ext4 ro,seclabel,relatime 0 0",
      "/dev/block/dm-1 /system_ext ext4 ro,seclabel,relatime 0 0",
      "/dev/block/dm-2 /vendor ext4 ro,seclabel,relatime 0 0",
      "/dev/block/dm-9 /data ext4 rw,seclabel,nosuid 0 0",
    )
    assertFalse(MountTable.systemWritable(lines))
  }

  @Test
  fun `a system partition mounted read-write is`() {
    assertTrue(MountTable.systemWritable(listOf("/dev/block/dm-0 /system ext4 rw,seclabel,relatime 0 0")))
    assertTrue(MountTable.systemWritable(listOf("/dev/block/dm-0 / ext4 rw,seclabel 0 0")))
  }

  @Test
  fun `the data partition being writable says nothing`() {
    assertFalse(MountTable.systemWritable(listOf("/dev/block/dm-9 /data ext4 rw,seclabel 0 0")))
  }

  @Test
  fun `an option that only contains rw is not rw`() {
    assertFalse(MountTable.systemWritable(listOf("/dev/block/dm-0 /system ext4 ro,errors=remount-rw 0 0")))
  }

  @Test
  fun `short or empty lines are skipped`() {
    assertFalse(MountTable.systemWritable(listOf("", "garbage", "a b")))
  }

  @Test
  fun `a magisk mount is found by its source or its mount point`() {
    assertTrue(MountTable.hasMagiskMount(listOf("magisk /system/bin tmpfs rw 0 0")))
    assertTrue(MountTable.hasMagiskMount(listOf("tmpfs /sbin/.magisk tmpfs rw 0 0")))
    assertFalse(MountTable.hasMagiskMount(listOf("/dev/block/dm-0 /system ext4 ro 0 0")))
  }
}
