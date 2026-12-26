//! The version of the feature interface, and the ranges a feature may ask of it (`web/src/feature/version.ts`).

/// As `web/src/engine/layers/migrate.ts` has it.
pub const ENGINE_API: &str = "0.2.0";

type Version = [u64; 3];

/// One comparator's versions, as the least and the first past them; `None` for text that is no comparator.
fn span(text: &str) -> Option<(Option<Version>, Option<Version>)> {
    let operator = ["^", "~", ">=", "<=", ">", "<", "="].into_iter().find(|operator| text.starts_with(operator)).unwrap_or("");
    let rest = &text[operator.len()..];
    let mut given = Vec::new();
    let mut parts = 0;
    for part in rest.strip_prefix('v').unwrap_or(rest).split('.') {
        parts += 1;
        if part.is_empty() || parts > 3 || !(part == "x" || part == "*" || part.bytes().all(|byte| byte.is_ascii_digit())) {
            return None;
        }
        if let Ok(number) = part.parse::<u64>() {
            given.push(number);
        }
    }
    let mut least: Version = [0; 3];
    least[..given.len()].copy_from_slice(&given);
    let past = |place: Option<usize>| {
        place.map(|place| {
            let mut next: Version = [0; 3];
            next[..=place].copy_from_slice(&least[..=place]);
            next[place] += 1;
            next
        })
    };
    let last = given.len().checked_sub(1);
    let whole = past(last);
    Some(match operator {
        ">=" => (Some(least), None),
        ">" => (whole, None),
        "<" => (None, Some(least)),
        "<=" => (None, whole),
        "~" => (Some(least), past(last.map(|last| last.min(1)))),
        "^" => (Some(least), past(given.iter().position(|&part| part > 0).or(last))),
        _ => (Some(least), whole),
    })
}

/// Whether `ENGINE_API` lies in a semver range such as `>=0.2 <0.3`, `^0.2` or `0.2.x || 0.3`; `None` for a range that cannot be read.
pub fn satisfies(range: &str) -> Option<bool> {
    let mut at: Version = [0; 3];
    for (place, part) in ENGINE_API.split('.').enumerate() {
        at[place] = part.parse().expect("three numbers");
    }
    let joined = regex::Regex::new(r"([<>=~^])\s+").expect("a pattern").replace_all(range, "$1").into_owned();
    let mut fits = false;
    for choice in joined.split("||") {
        let mut words: Vec<&str> = choice.split_whitespace().collect();
        if words.is_empty() {
            words.push("");
        }
        let mut every = true;
        for word in words {
            let (least, past) = span(word)?;
            every &= least.is_none_or(|least| at >= least) && past.is_none_or(|past| at < past);
        }
        fits |= every;
    }
    Some(fits)
}
