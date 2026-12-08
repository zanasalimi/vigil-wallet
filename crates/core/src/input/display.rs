//! Makes third-party text (token names, dapp names, ENS names) safe to show.
//!
//! The text is NFKC-normalised, bidi controls are replaced with a visible `[U+XXXX]`
//! marker, invisible and control characters are removed, and the result is capped.
//! Flags tell the UI what was found so it can warn; the cleaned text alone is not a
//! verdict that the name is genuine.

use unicode_normalization::{UnicodeNormalization, is_nfkc};

/// Input beyond this many bytes is ignored. Applied before normalisation, which can
/// expand a single character into eighteen.
pub const MAX_INPUT_BYTES: usize = 4096;
/// Upper bound on the `max_chars` a caller may ask for.
pub const MAX_DISPLAY_CHARS: usize = 256;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct DisplayFlags {
    /// NFKC changed the text, e.g. full-width letters or ligatures.
    pub normalized: bool,
    /// Bidi controls were present; they are shown as `[U+XXXX]`.
    pub bidi_controls: bool,
    /// Zero-width or other invisible characters were removed.
    pub invisible_chars: bool,
    /// Control characters or line separators were removed.
    pub control_chars: bool,
    /// Letters from more than one of Latin, Greek, Cyrillic, Armenian and Cherokee, whose
    /// look-alike letters are the usual material for spoofed names.
    pub mixed_scripts: bool,
    /// The text was cut to fit.
    pub truncated: bool,
}

impl DisplayFlags {
    /// Whether the UI should warn. Normalisation and truncation alone are not suspicious.
    pub fn is_suspicious(&self) -> bool {
        self.bidi_controls || self.invisible_chars || self.control_chars || self.mixed_scripts
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sanitized {
    pub text: String,
    pub flags: DisplayFlags,
}

/// Returns at most `max_chars` characters (capped at [`MAX_DISPLAY_CHARS`]). A revealed
/// bidi control is either shown whole or not at all.
pub fn sanitize(input: &str, max_chars: usize) -> Sanitized {
    let max_chars = max_chars.min(MAX_DISPLAY_CHARS);
    let mut flags = DisplayFlags::default();
    let (input, cut) = prefix_within(input, MAX_INPUT_BYTES);
    flags.truncated = cut;

    // Removed before normalising so that the characters on either side can compose,
    // which keeps the output stable when it is sanitised again.
    let mut visible = String::with_capacity(input.len());
    for c in input.chars() {
        if !drop_hidden(c, &mut flags) {
            visible.push(c);
        }
    }
    flags.normalized = !is_nfkc(&visible);

    let mut text = String::new();
    let mut count = 0usize;
    let mut scripts = 0u8;
    for c in visible.nfkc() {
        if is_bidi_control(c) {
            flags.bidi_controls = true;
            let marker = format!("[U+{:04X}]", u32::from(c));
            if count.saturating_add(marker.len()) > max_chars {
                flags.truncated = true;
                break;
            }
            text.push_str(&marker);
            count = count.saturating_add(marker.len());
            continue;
        }
        // Normalisation does not produce these today; checked again in case a future
        // Unicode version does.
        if drop_hidden(c, &mut flags) {
            continue;
        }
        if count >= max_chars {
            flags.truncated = true;
            break;
        }
        scripts |= confusable_script(c);
        text.push(c);
        count = count.saturating_add(1);
    }
    flags.mixed_scripts = scripts.count_ones() > 1;
    Sanitized { text, flags }
}

/// True for characters that are never shown as they are: bidi controls, invisible
/// characters and controls. Used to keep them out of names in other parsers.
pub(crate) fn is_hidden(c: char) -> bool {
    is_bidi_control(c) || is_invisible(c) || is_control(c)
}

fn drop_hidden(c: char, flags: &mut DisplayFlags) -> bool {
    if is_invisible(c) {
        flags.invisible_chars = true;
        true
    } else if is_control(c) {
        flags.control_chars = true;
        true
    } else {
        false
    }
}

fn prefix_within(input: &str, max_bytes: usize) -> (&str, bool) {
    if input.len() <= max_bytes {
        return (input, false);
    }
    let mut end = max_bytes;
    while !input.is_char_boundary(end) {
        end = end.saturating_sub(1);
    }
    (input.get(..end).unwrap_or_default(), true)
}

fn is_bidi_control(c: char) -> bool {
    matches!(
        c,
        '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200E}' | '\u{200F}' | '\u{061C}'
    )
}

fn is_invisible(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{034F}'
            | '\u{115F}'
            | '\u{1160}'
            | '\u{17B4}'
            | '\u{17B5}'
            | '\u{180E}'
            | '\u{200B}'..='\u{200D}'
            | '\u{2060}'..='\u{2064}'
            | '\u{3164}'
            | '\u{FEFF}'
            | '\u{FFA0}'
            | '\u{1D173}'..='\u{1D17A}'
            | '\u{E0000}'..='\u{E007F}'
    )
}

fn is_control(c: char) -> bool {
    c.is_control() || matches!(c, '\u{2028}' | '\u{2029}')
}

const LATIN: u8 = 1;
const GREEK: u8 = 1 << 1;
const CYRILLIC: u8 = 1 << 2;
const ARMENIAN: u8 = 1 << 3;
const CHEROKEE: u8 = 1 << 4;

/// The script of a letter, limited to the scripts with many Latin look-alikes. Other
/// scripts mixed with Latin (Han, Arabic, emoji) are common in real names and are not
/// look-alikes, so they are not counted.
fn confusable_script(c: char) -> u8 {
    if !c.is_alphabetic() {
        return 0;
    }
    match c {
        'a'..='z'
        | 'A'..='Z'
        | '\u{00C0}'..='\u{024F}'
        | '\u{0250}'..='\u{02AF}'
        | '\u{1D00}'..='\u{1D7F}'
        | '\u{1E00}'..='\u{1EFF}'
        | '\u{2C60}'..='\u{2C7F}'
        | '\u{A720}'..='\u{A7FF}'
        | '\u{AB30}'..='\u{AB6F}' => LATIN,
        '\u{0370}'..='\u{03FF}' | '\u{1F00}'..='\u{1FFF}' => GREEK,
        '\u{0400}'..='\u{052F}'
        | '\u{1C80}'..='\u{1C8F}'
        | '\u{2DE0}'..='\u{2DFF}'
        | '\u{A640}'..='\u{A69F}' => CYRILLIC,
        '\u{0531}'..='\u{058F}' | '\u{FB13}'..='\u{FB17}' => ARMENIAN,
        '\u{13A0}'..='\u{13FF}' | '\u{AB70}'..='\u{ABBF}' => CHEROKEE,
        _ => 0,
    }
}
