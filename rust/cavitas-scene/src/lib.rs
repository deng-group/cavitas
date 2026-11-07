//! Native v10 documents and kernel-compatible resource encoders. No Python or window dependencies.
pub mod document;
pub use document::{bond_pairs, build, build_columns, build_columns_with_topology, build_with_topology, polyhedra_columns, polyhedra_records, BondColumns, Built, Columns, PolyhedraColumns, PolyhedraInput};
pub mod pack;
pub mod canonical;

pub mod context;
