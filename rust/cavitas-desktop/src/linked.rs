//! A notebook's linked view, handed to the app (`spec/desktop/app.md`, "Notebook links open in the app").
//!
//! The page a notebook session serves offers itself as `cavitas-view://open?url=<page>`. The app reads the scene from
//! the session's `data` route and opens it as a tab of its own, drawn by the app. It reads only what is
//! plainly such a page: `http` on loopback, a port, and the session's name, `cavitas-` and ten hex digits, as the whole
//! path. Anything else is refused, so no web page can steer the app to a site of its choosing.

/// The scheme the app answers, declared in its Info.plist.
pub const SCHEME: &str = "cavitas-view";
/// What every session's name starts with: the key that says a link is cavitas's.
pub const NAME_PREFIX: &str = "cavitas-";

/// A linked page the app may open.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkedPage {
    /// The session's address, `http://127.0.0.1:<port>/cavitas-<ten hex>/`; its `data` route is the scene.
    pub url: String,
    /// The session's name.
    pub name: String,
}

/// The page a `cavitas-view://open?url=…` link names, or None for any other link.
pub fn page(link: &str) -> Option<LinkedPage> {
    let rest = link.strip_prefix(SCHEME)?.strip_prefix(':')?;
    let rest = rest.strip_prefix("//").unwrap_or(rest);
    let query = rest.strip_prefix("open")?.trim_start_matches('/').strip_prefix('?')?;
    let encoded = query.split('&').find_map(|pair| pair.strip_prefix("url="))?;
    let target = decode(encoded)?;
    let after = target.strip_prefix("http://")?;
    let (authority, path) = after.split_once('/')?;
    let (host, port) = authority.rsplit_once(':')?;
    if !matches!(host, "127.0.0.1" | "localhost" | "[::1]") || port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let name = path.strip_suffix('/').unwrap_or(path);
    let digits = name.strip_prefix(NAME_PREFIX)?;
    if digits.len() != 10 || !digits.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return None;
    }
    Some(LinkedPage { url: format!("http://{host}:{port}/{name}/"), name: name.to_owned() })
}

/// Percent-decoding of one query value; None for a malformed escape or text that is not UTF-8.
fn decode(value: &str) -> Option<String> {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        match bytes[at] {
            b'%' => {
                let hex = std::str::from_utf8(bytes.get(at + 1..at + 3)?).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                at += 3;
            }
            b'+' => {
                out.push(b' ');
                at += 1;
            }
            other => {
                out.push(other);
                at += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_served_page_on_loopback_is_read_at_its_own_address() {
        let page = page("cavitas-view://open?url=http%3A%2F%2F127.0.0.1%3A8766%2Fcavitas-0a1b2c3d4e%2F").unwrap();
        assert_eq!(page.url, "http://127.0.0.1:8766/cavitas-0a1b2c3d4e/");
        assert_eq!(page.name, "cavitas-0a1b2c3d4e");
        assert!(super::page("cavitas-view://open?url=http%3A%2F%2Flocalhost%3A9000%2Fcavitas-0123456789").is_some());
    }

    #[test]
    fn anything_but_a_served_page_on_loopback_is_refused() {
        for link in [
            "cavitas-view://open?url=http%3A%2F%2Fexample.org%3A80%2Fcavitas-0a1b2c3d4e%2F",
            "cavitas-view://open?url=https%3A%2F%2F127.0.0.1%3A8766%2Fcavitas-0a1b2c3d4e%2F",
            "cavitas-view://open?url=http%3A%2F%2F127.0.0.1%3A8766%2Fcavitas-0a1b2c3d4e%2Fexport",
            "cavitas-view://open?url=http%3A%2F%2F127.0.0.1%2Fcavitas-0a1b2c3d4e%2F",
            "cavitas-view://open?url=http%3A%2F%2F127.0.0.1.evil.org%3A1%2Fcavitas-0a1b2c3d4e%2F",
            "cavitas-view://open?url=http%3A%2F%2F127.0.0.1%3A8766%2Fcavitas-ZZZZZZZZZZ%2F",
            "cavitas-view://close?url=http%3A%2F%2F127.0.0.1%3A8766%2Fcavitas-0a1b2c3d4e%2F",
            "https://127.0.0.1:8766/cavitas-0a1b2c3d4e/",
            "cavitas-view://open?url=%ZZ",
            // The bare digits are no cavitas name: the prefix is the key.
            "cavitas-view://open?url=http%3A%2F%2F127.0.0.1%3A8766%2F0a1b2c3d4e%2F",
        ] {
            assert_eq!(page(link), None, "{link}");
        }
    }
}
