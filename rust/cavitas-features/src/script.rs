//! Whether a feature's script is one ES module that exports the feature, read as `cavitas/features/script.py` reads it.
use regex::Regex;

fn found(pattern: &str, script: &str) -> bool {
    Regex::new(pattern).expect("a pattern").is_match(script)
}

/// Why `script` is no feature's script, or `None` where it is one.
pub fn refusal(script: &str, name: &str) -> Option<String> {
    if found(r#"(?m)^(?:import\s*["'{*]|import\s+[\w$]|export\s*(?:\*|\{[^{}]*\})\s*(?:as\s+[\w$]+\s*)?from\b)"#, script) {
        return Some(format!("\"{name}\" imports another file; a feature's script is one file, so bundle what it uses into it"));
    }
    if !exports(script) {
        return Some(format!("\"{name}\" exports no feature: it needs export default {{ id, name, engineApi, activate }} or export function activate(api)"));
    }
    None
}

fn exports(script: &str) -> bool {
    let last = Regex::new(r"(?:^|[;}\s])export\s*\{([^{}]*)\}\s*;?\s*(?://[^\n]*\s*)*\z").expect("a pattern");
    let handed = last.captures(script).is_some_and(|last| last[1].split(',').any(|specifier| matches!(specifier.split_whitespace().last(), Some("default" | "activate"))));
    handed || found(r"(?m)^export\s+default\b", script) || found(r"(?m)^export\s+(?:(?:async\s+)?function|const|let|var)\s+activate\b", script)
}
