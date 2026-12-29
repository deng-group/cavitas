//! Neighbours, bonds and coordination polyhedra over periodic cells: columns in, columns out
//! (`spec/rust/workspace.md`).

pub mod bonds;
pub mod cavity;
#[cfg(any(feature = "python", test))]
mod cavity_snap;
#[cfg(feature = "cavity-gpu")]
mod cavity_gpu;
pub mod components;
pub mod contacts;
pub mod hull;
pub mod images;
pub mod lattice;
pub mod neighbours;
mod parallel;
pub mod polyhedra;
pub mod scene;

pub use bonds::{bond_rows, bonds, BondRow, CutoffTable};
pub use neighbours::{Neighbour, PeriodicGrid};

#[cfg(feature = "python")]
pub mod python;
#[cfg(feature = "python")]
mod python_polyhedra;
#[cfg(feature = "python")]
mod python_topology;
#[cfg(feature = "python")]
mod python_scene;
#[cfg(feature = "python")]
mod python_cavity;
#[cfg(feature = "python")]
mod python_cavity_fields;
#[cfg(feature = "python")]
mod python_cavity_gradient;

#[cfg(any(feature = "python", test))]
mod cavity_clearance;
#[cfg(feature = "python")]
mod python_cavity_frames;
