// Adapted from megane, MIT, Copyright (c) 2025 hodakamori.
// Revision 864a9b1e2a89b89063bcc5a7ad7cff733e0f719a; see ../../LICENSE-megane.
// Scientific numbers widened to f64; connectivity is built by cavitas-geometry.
//! Shared CIF 1.1 lexer for the small-molecule CIF (`cif.rs`) and the
//! PDBx/mmCIF (`mmcif.rs`) parsers.
//!
//! A CIF document is a stream of whitespace-separated tokens, not a sequence
//! of lines: a `loop_` row may wrap onto several lines, and a single value may
//! contain spaces when it is quoted. The rules implemented here follow the
//! CIF 1.1 syntax:
//!
//! * `#` at the start of a token begins a comment that runs to end of line.
//! * `'…'` / `"…"` quote a value; a quote only closes the value when it is
//!   followed by whitespace or end of input, so `'O5'' ` style embedded quotes
//!   survive (`"C1'"` → `C1'`). A quoted value may not span lines.
//! * A `;` in column 0 opens a multi-line text field that is closed by the next
//!   line starting with `;`.
//! * Unquoted `?` (unknown) and `.` (inapplicable) are missing values; quoted
//!   `'?'` / `'.'` are literal strings.
//! * `loop_`, `data_…`, `save_…`, `global_` and `stop_` are reserved words and
//!   any bare token starting with `_` is a tag.
//!
//! Every value is a borrowed slice of the input, so lexing allocates nothing.
//! A [`Document`] records only loop headers and byte spans; loop rows are
//! re-lexed on demand by a [`RowCursor`], which keeps memory flat even for
//! million-atom mmCIF files.

/// One CIF data value.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Value<'a> {
    /// The value text without its delimiters (quotes or `;` lines).
    pub text: &'a str,
    /// `true` when the value was quoted or was a `;` text field.
    pub quoted: bool,
}

/// The value used for a column a row does not carry.
pub const MISSING: Value<'static> = Value {
    text: "?",
    quoted: false,
};

impl<'a> Value<'a> {
    /// `true` for the unquoted CIF null values `?` (unknown) and `.`
    /// (inapplicable).
    pub fn is_missing(&self) -> bool {
        !self.quoted && (self.text == "?" || self.text == ".")
    }

    /// The value text, or `None` when the value is missing.
    pub fn get(&self) -> Option<&'a str> {
        if self.is_missing() {
            None
        } else {
            Some(self.text)
        }
    }

    /// Parse the value as a CIF number (standard uncertainty stripped).
    pub fn as_f64(&self) -> Option<f64> {
        self.get().and_then(parse_cif_number)
    }

    /// Parse the value as an unsigned integer.
    pub fn as_u32(&self) -> Option<u32> {
        self.get().and_then(|s| s.parse().ok())
    }
}

/// Strip a trailing parenthesized standard uncertainty from a CIF number.
/// e.g. `"5.6402(1)"` → `"5.6402"`, `"90.000"` → `"90.000"`.
pub fn strip_su(s: &str) -> &str {
    match s.find('(') {
        Some(i) => &s[..i],
        None => s,
    }
}

/// Parse a CIF numeric value such as `1.23`, `-0.5(2)` or `1.2E-3(4)`.
/// Missing values and non-numbers return `None`.
pub fn parse_cif_number(s: &str) -> Option<f64> {
    strip_su(s.trim()).parse().ok()
}

/// Strip a single pair of surrounding single/double quotes from a raw value.
pub fn strip_quotes(s: &str) -> &str {
    let s = s.trim();
    let b = s.as_bytes();
    if b.len() >= 2
        && ((b[0] == b'\'' && b[b.len() - 1] == b'\'') || (b[0] == b'"' && b[b.len() - 1] == b'"'))
    {
        return &s[1..s.len() - 1];
    }
    s
}

/// Case-insensitive ASCII `starts_with`.
pub fn starts_with_ci(s: &str, prefix: &str) -> bool {
    s.len() >= prefix.len() && s.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}

/// Case-insensitive ASCII substring test, used as a cheap pre-check before
/// lexing a whole document for a rarely present tag.
pub fn contains_ci(hay: &str, needle: &str) -> bool {
    let (h, n) = (hay.as_bytes(), needle.as_bytes());
    let Some(&first) = n.first() else {
        return true;
    };
    if h.len() < n.len() {
        return false;
    }
    let (lo, up) = (first.to_ascii_lowercase(), first.to_ascii_uppercase());
    let last = h.len() - n.len();
    let mut i = 0;
    while let Some(k) = h[i..=last].iter().position(|&c| c == lo || c == up) {
        i += k;
        if h[i..i + n.len()].eq_ignore_ascii_case(n) {
            return true;
        }
        if i == last {
            break;
        }
        i += 1;
    }
    false
}

/// A lexical CIF token.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Token<'a> {
    /// A data name such as `_cell_length_a` (original case).
    Tag(&'a str),
    Value(Value<'a>),
    Loop,
    /// `data_<name>`; carries the block name.
    DataBlock(&'a str),
    /// `save_<name>` (empty name for a save-frame terminator).
    Save(&'a str),
    Global,
    Stop,
}

/// CIF whitespace (space, tab, CR, LF, VT, FF) as a lookup table: the lexer
/// tests every input byte against it.
const WS: [bool; 256] = {
    let mut t = [false; 256];
    t[b' ' as usize] = true;
    t[b'\t' as usize] = true;
    t[b'\r' as usize] = true;
    t[b'\n' as usize] = true;
    t[0x0b] = true;
    t[0x0c] = true;
    t
};

#[inline]
fn is_ws(b: u8) -> bool {
    WS[b as usize]
}

/// Classify a bare (unquoted) word as a tag, reserved word, or value.
fn classify_bare(word: &str) -> Token<'_> {
    let b = word.as_bytes();
    if b[0] == b'_' {
        return Token::Tag(word);
    }
    // Reserved words all start with d/g/l/s; skip the comparisons otherwise.
    if matches!(b[0] | 0x20, b'd' | b'g' | b'l' | b's') && b.len() >= 5 {
        if word.eq_ignore_ascii_case("loop_") {
            return Token::Loop;
        } else if starts_with_ci(word, "data_") {
            return Token::DataBlock(&word[5..]);
        } else if starts_with_ci(word, "save_") {
            return Token::Save(&word[5..]);
        } else if word.eq_ignore_ascii_case("global_") {
            return Token::Global;
        } else if word.eq_ignore_ascii_case("stop_") {
            return Token::Stop;
        }
    }
    Token::Value(Value {
        text: word,
        quoted: false,
    })
}

/// Streaming CIF tokenizer over `text[pos..end]`.
pub struct Lexer<'a> {
    text: &'a str,
    pos: usize,
    end: usize,
}

impl<'a> Lexer<'a> {
    pub fn new(text: &'a str) -> Self {
        Self {
            text,
            pos: 0,
            end: text.len(),
        }
    }

    /// Lex only `text[start..end]` while still resolving column-0 `;` and
    /// quote-closing rules against the full text.
    fn with_range(text: &'a str, start: usize, end: usize) -> Self {
        Self {
            text,
            pos: start,
            end,
        }
    }

    /// Byte offset just past the last token returned.
    pub fn position(&self) -> usize {
        self.pos
    }

    fn skip_ws_and_comments(&mut self) {
        let b = &self.text.as_bytes()[..self.end];
        let mut i = self.pos;
        loop {
            i += b[i..]
                .iter()
                .position(|&c| !is_ws(c))
                .unwrap_or(b.len() - i);
            if i < b.len() && b[i] == b'#' {
                i += b[i..]
                    .iter()
                    .position(|&c| c == b'\n')
                    .unwrap_or(b.len() - i);
            } else {
                break;
            }
        }
        self.pos = i;
    }

    /// Next token together with the byte offset where it starts.
    pub fn next_spanned(&mut self) -> Option<(usize, Token<'a>)> {
        self.skip_ws_and_comments();
        if self.pos >= self.end {
            return None;
        }
        let text = self.text;
        let b = text.as_bytes();
        let start = self.pos;
        let c = b[start];

        // Multi-line text field: `;` in column 0 up to the next `\n;`.
        if c == b';' && (start == 0 || b[start - 1] == b'\n') {
            let body = start + 1;
            let (content_end, next) = match text[body..self.end].find("\n;") {
                Some(k) => (body + k, body + k + 2),
                None => (self.end, self.end),
            };
            let mut content = &text[body..content_end];
            if let Some(stripped) = content.strip_suffix('\r') {
                content = stripped;
            }
            self.pos = next;
            return Some((
                start,
                Token::Value(Value {
                    text: content,
                    quoted: true,
                }),
            ));
        }

        // Quoted value: closes on a matching quote followed by whitespace/EOF.
        if c == b'\'' || c == b'"' {
            let mut i = start + 1;
            while i < self.end {
                let d = b[i];
                if d == b'\n' {
                    break;
                }
                if d == c && (i + 1 >= b.len() || is_ws(b[i + 1])) {
                    self.pos = i + 1;
                    return Some((
                        start,
                        Token::Value(Value {
                            text: &text[start + 1..i],
                            quoted: true,
                        }),
                    ));
                }
                i += 1;
            }
            // Unterminated: take the rest of the line (lenient, as before).
            self.pos = i;
            let mut content = &text[start + 1..i];
            if let Some(stripped) = content.strip_suffix('\r') {
                content = stripped;
            }
            return Some((
                start,
                Token::Value(Value {
                    text: content,
                    quoted: true,
                }),
            ));
        }

        // Bare word.
        let rest = &b[start + 1..self.end];
        let i = start + 1 + rest.iter().position(|&c| is_ws(c)).unwrap_or(rest.len());
        self.pos = i;
        Some((start, classify_bare(&text[start..i])))
    }
}

impl<'a> Iterator for Lexer<'a> {
    type Item = Token<'a>;

    fn next(&mut self) -> Option<Token<'a>> {
        self.next_spanned().map(|(_, t)| t)
    }
}

// Split one line into its (quote-aware) values. Used where a format is
// conventionally line-oriented and the file may be malformed (symmetry
// operation loops).
include!("cif_tokens.rs");
