//! Features installed from a zip, for the app and its `cavitas` command (`spec/engine/extensions.md`). The Python package
//! does the same in `cavitas/features/`: one folder, one record, and a zip refused in the same words
//! (`tests/data/feature-bundles.json`).
pub mod bundle;
pub mod cli;
pub mod python;
mod script;
pub mod store;
pub mod versions;
mod zip;

#[cfg(test)]
mod tests;

/// Why a feature cannot be installed, in the sentence to show.
#[derive(Clone, Debug, PartialEq)]
pub struct Refused(pub String);

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl From<std::io::Error> for Refused {
    fn from(error: std::io::Error) -> Refused {
        Refused(error.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Refused>;

fn refused<T>(sentence: impl Into<String>) -> Result<T> {
    Err(Refused(sentence.into()))
}
