//! Character classes the decoders and the display sanitiser must agree on.

/// Unicode's Default_Ignorable_Code_Point set, which renders as nothing, plus the line and
/// paragraph separators, the interlinear annotation marks and the blank braille cell, which a
/// reader takes for a space. Written out because the standard library has no such property.
pub(crate) fn is_default_ignorable(code: u32) -> bool {
    matches!(code,
        0x00AD | 0x034F | 0x061C | 0x115F..=0x1160 | 0x17B4..=0x17B5 | 0x180B..=0x180F
        | 0x200B..=0x200F | 0x2028..=0x202E | 0x2060..=0x206F | 0x2800 | 0x3164
        | 0xFE00..=0xFE0F | 0xFEFF | 0xFFA0 | 0xFFF0..=0xFFFB
        | 0x1BCA0..=0x1BCA3 | 0x1D173..=0x1D17A | 0xE0000..=0xE0FFF)
}
