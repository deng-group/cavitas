// Adapted from megane, MIT, Copyright (c) 2025 hodakamori.
// Revision 864a9b1e2a89b89063bcc5a7ad7cff733e0f719a; see ../../LICENSE-megane.
// Scientific numbers widened to f64; connectivity is built by cavitas-geometry.
pub fn split_line(line: &str) -> Vec<&str> {
    Lexer::new(line)
        .filter_map(|t| match t {
            Token::Value(v) => Some(v.text),
            Token::Tag(s) => Some(s),
            _ => None,
        })
        .collect()
}

/// A `loop_` block: its tags plus the byte span of its values.
#[derive(Debug)]
pub struct Loop<'a> {
    text: &'a str,
    /// Loop tags in original case.
    pub tags: Vec<&'a str>,
    start: usize,
    end: usize,
    n_values: usize,
}

impl<'a> Loop<'a> {
    /// Column index of `tag` (case-insensitive).
    pub fn column(&self, tag: &str) -> Option<usize> {
        self.tags.iter().position(|t| t.eq_ignore_ascii_case(tag))
    }

    /// `true` when any tag starts with `prefix` (case-insensitive).
    pub fn has_tag_prefix(&self, prefix: &str) -> bool {
        self.tags.iter().any(|t| starts_with_ci(t, prefix))
    }

    /// Number of complete rows.
    pub fn n_rows(&self) -> usize {
        self.n_values / self.tags.len()
    }

    /// Number of values in a trailing incomplete row (0 when the value count
    /// is a multiple of the column count).
    pub fn partial_row_len(&self) -> usize {
        self.n_values % self.tags.len()
    }

    /// The raw text holding the loop's values.
    pub fn body(&self) -> &'a str {
        &self.text[self.start..self.end]
    }

    /// A cursor over the loop's complete rows.
    pub fn cursor(&self) -> RowCursor<'a> {
        RowCursor {
            lex: Lexer::with_range(self.text, self.start, self.end),
            ncols: self.tags.len(),
            row: Vec::with_capacity(self.tags.len()),
        }
    }

    /// All complete rows, collected (for small categories).
    pub fn rows(&self) -> Vec<Vec<Value<'a>>> {
        let mut out = Vec::with_capacity(self.n_rows());
        let mut cur = self.cursor();
        while let Some(row) = cur.next_row() {
            out.push(row.to_vec());
        }
        out
    }
}

/// Re-lexes a loop body one row at a time into a reused buffer.
pub struct RowCursor<'a> {
    lex: Lexer<'a>,
    ncols: usize,
    row: Vec<Value<'a>>,
}

impl<'a> RowCursor<'a> {
    /// The rows of `ncols` values in a stretch of `text`.
    pub fn over(text: &'a str, stretch: std::ops::Range<usize>, ncols: usize) -> Self {
        RowCursor { lex: Lexer::with_range(text, stretch.start, stretch.end), ncols, row: Vec::with_capacity(ncols) }
    }

    /// The next complete row, or `None` at the end of the loop (a trailing
    /// incomplete row is not returned; see [`Loop::partial_row_len`]).
    pub fn next_row(&mut self) -> Option<&[Value<'a>]> {
        self.row.clear();
        while self.row.len() < self.ncols {
            match self.lex.next() {
                Some(Token::Value(v)) => self.row.push(v),
                _ => return None,
            }
        }
        Some(&self.row)
    }
}

/// A top-level CIF item.
#[derive(Debug)]
pub enum Item<'a> {
    /// A `_tag value` pair.
    Pair {
        tag: &'a str,
        value: Value<'a>,
    },
    Loop(Loop<'a>),
}

/// A lexed CIF document: every tag/value pair and loop, in file order, across
/// all data blocks.
#[derive(Debug)]
pub struct Document<'a> {
    pub items: Vec<Item<'a>>,
}

impl<'a> Document<'a> {
    pub fn parse(text: &'a str) -> Self {
        let mut lex = Lexer::new(text);
        let mut items = Vec::new();
        let mut pending = lex.next_spanned();
        while let Some((_, tok)) = pending {
            pending = lex.next_spanned();
            match tok {
                Token::Tag(tag) => {
                    // A tag without a value (malformed) is ignored and the
                    // following token is processed normally.
                    if let Some((_, Token::Value(value))) = pending {
                        items.push(Item::Pair { tag, value });
                        pending = lex.next_spanned();
                    }
                }
                Token::Loop => {
                    let mut tags = Vec::new();
                    while let Some((_, Token::Tag(t))) = pending {
                        tags.push(t);
                        pending = lex.next_spanned();
                    }
                    let start = pending.map_or(text.len(), |(s, _)| s);
                    let mut end = start;
                    let mut n_values = 0usize;
                    while let Some((_, Token::Value(_))) = pending {
                        n_values += 1;
                        end = lex.position();
                        pending = lex.next_spanned();
                    }
                    if !tags.is_empty() {
                        items.push(Item::Loop(Loop {
                            text,
                            tags,
                            start,
                            end,
                            n_values,
                        }));
                    }
                }
                // Block headers, save frames and stray values carry nothing
                // the structure parsers read.
                _ => {}
            }
        }
        Document { items }
    }

    /// All loops in file order.
    pub fn loops(&self) -> impl Iterator<Item = &Loop<'a>> {
        self.items.iter().filter_map(|it| match it {
            Item::Loop(l) => Some(l),
            Item::Pair { .. } => None,
        })
    }

    /// All `_tag value` pairs in file order.
    pub fn pairs(&self) -> impl Iterator<Item = (&'a str, Value<'a>)> + '_ {
        self.items.iter().filter_map(|it| match it {
            Item::Pair { tag, value } => Some((*tag, *value)),
            Item::Loop(_) => None,
        })
    }

    /// The value of the last `tag value` pair named `tag` (case-insensitive).
    pub fn value(&self, tag: &str) -> Option<Value<'a>> {
        self.pairs()
            .filter(|(t, _)| t.eq_ignore_ascii_case(tag))
            .last()
            .map(|(_, v)| v)
    }

    /// `true` when any pair tag or loop tag starts with `prefix`.
    pub fn has_tag_prefix(&self, prefix: &str) -> bool {
        self.items.iter().any(|it| match it {
            Item::Pair { tag, .. } => starts_with_ci(tag, prefix),
            Item::Loop(l) => l.has_tag_prefix(prefix),
        })
    }

    /// The rows of a dotted category (e.g. `_struct_conn.`).
    ///
    /// The first `loop_` holding a tag with `prefix` wins; when the category
    /// is not looped, its `tag value` pairs (the single-record form PDB
    /// entries use for one-row categories) become one row.
    pub fn category(&self, prefix: &str) -> Category<'a> {
        if let Some(l) = self.loops().find(|l| l.has_tag_prefix(prefix)) {
            return Category {
                tags: l.tags.clone(),
                rows: l.rows(),
            };
        }
        let (tags, row): (Vec<&str>, Vec<Value>) = self
            .pairs()
            .filter(|(t, _)| starts_with_ci(t, prefix))
            .unzip();
        Category {
            tags,
            rows: if row.is_empty() {
                Vec::new()
            } else {
                vec![row]
            },
        }
    }
}

/// The tags and rows of one category.
#[derive(Debug)]
pub struct Category<'a> {
    pub tags: Vec<&'a str>,
    pub rows: Vec<Vec<Value<'a>>>,
}

impl<'a> Category<'a> {
    /// Column index of `tag` (case-insensitive).
    pub fn col(&self, tag: &str) -> Option<usize> {
        self.tags.iter().position(|t| t.eq_ignore_ascii_case(tag))
    }
}

/// Fetch a row value by optional column index; absent columns read as
/// missing.
pub fn field<'a>(row: &[Value<'a>], idx: Option<usize>) -> Value<'a> {
    idx.and_then(|i| row.get(i).copied()).unwrap_or(MISSING)
}

